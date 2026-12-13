"""Train multi-horizon LightGBM quantile forecaster (P10, P50, P90) on real Karnataka mandi data.

Uses the pasted Kaggle archive (archive/parquet/2022-2026.parquet) filtered to State == 'Karnataka'
plus any verified Karnataka rows in data/processed/panel.parquet.
Saves models to models/lgb_h{h}_q{10,50,90}.pkl, cqr_offset_h{h}.pkl, updates models/registry.json,
and writes evaluation metrics to reports/forecast_metrics_report.md.
"""

import os
import glob
import json
import pickle
import logging
from datetime import datetime
from typing import Dict, List, Tuple

import numpy as np
import pandas as pd
import lightgbm as lgb
import yaml

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("train_karnataka_model")


def load_config(config_path: str = "config.yaml") -> dict:
    with open(config_path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def pinball_loss(y_true: np.ndarray, y_pred: np.ndarray, alpha: float) -> float:
    diff = y_true - y_pred
    return float(np.mean(np.maximum(alpha * diff, (alpha - 1.0) * diff)))


def fix_quantile_crossing(p10: np.ndarray, p50: np.ndarray, p90: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    stacked = np.stack([p10, p50, p90], axis=1)
    sorted_q = np.sort(stacked, axis=1)
    return sorted_q[:, 0], sorted_q[:, 1], sorted_q[:, 2]


def calibrate_conformal_quantiles(y_val: np.ndarray, p10_val: np.ndarray, p90_val: np.ndarray, target_coverage: float = 0.80) -> float:
    scores = np.maximum(p10_val - y_val, y_val - p90_val)
    offset = float(np.percentile(scores, target_coverage * 100))
    return max(0.0, offset * 1.02)


def load_karnataka_real_data() -> pd.DataFrame:
    """Load and clean real Karnataka mandi records from archive/parquet (2022-2026) and panel.parquet."""
    files = sorted(glob.glob("archive/parquet/202[2-6].parquet"))
    if not files:
        raise FileNotFoundError("No archive/parquet/202[2-6].parquet files found.")

    cols = ["State", "District", "Market", "Commodity", "Arrival_Date", "Min_Price", "Max_Price", "Modal_Price"]
    dfs = []
    for f in files:
        df_y = pd.read_parquet(f, columns=cols)
        ka = df_y[df_y["State"] == "Karnataka"].copy()
        if not ka.empty:
            dfs.append(ka)
            logger.info(f"Loaded {len(ka):,} Karnataka rows from {f}")

    df = pd.concat(dfs, ignore_index=True)
    df = df.rename(columns={
        "District": "district",
        "Market": "mandi",
        "Commodity": "crop",
        "Arrival_Date": "date",
        "Min_Price": "min_price",
        "Max_Price": "max_price",
        "Modal_Price": "modal_price",
    })
    df["date"] = pd.to_datetime(df["date"], errors="coerce")
    for c in ["min_price", "max_price", "modal_price"]:
        df[c] = pd.to_numeric(df[c], errors="coerce")

    df = df.dropna(subset=["date", "mandi", "crop", "modal_price"]).copy()
    df = df[(df["modal_price"] > 0) & (df["modal_price"] < 200000)].copy()

    # Merge any newer Karnataka rows from data/processed/panel.parquet if present
    panel_path = "data/processed/panel.parquet"
    if os.path.exists(panel_path):
        panel = pd.read_parquet(panel_path)
        if "is_synthetic" in panel.columns and not panel["is_synthetic"].any():
            ka_mandis = set(df["mandi"].unique())
            p_ka = panel[panel["mandi"].isin(ka_mandis)][["district", "mandi", "crop", "date", "min_price", "max_price", "modal_price"]].copy()
            if not p_ka.empty:
                p_ka["date"] = pd.to_datetime(p_ka["date"], errors="coerce")
                df = pd.concat([df, p_ka], ignore_index=True)
                logger.info(f"Merged {len(p_ka):,} additional Karnataka rows from {panel_path}")

    # Collapse multiple varieties/grades on the same (crop, mandi, date) to median modal_price
    df = (
        df.groupby(["crop", "mandi", "district", "date"], as_index=False)
        .agg({"min_price": "median", "max_price": "median", "modal_price": "median"})
    )
    df["data_provenance"] = "real"
    df["is_synthetic"] = False
    logger.info(
        f"Clean Karnataka daily series: {len(df):,} rows | "
        f"{df['crop'].nunique()} crops | {df['mandi'].nunique()} mandis | "
        f"{df['date'].min().date()} to {df['date'].max().date()}"
    )
    return df


def build_features(df: pd.DataFrame, horizon: int) -> pd.DataFrame:
    """Construct leak-free lag, rolling, momentum, and calendar features per (crop, mandi) series."""
    df = df.sort_values(["crop", "mandi", "date"]).reset_index(drop=True)

    # Reindex each (crop, mandi) with at least 60 observations onto its observed trading sequence
    counts = df.groupby(["crop", "mandi"])["date"].transform("count")
    df = df[counts >= 60].copy()

    g = df.groupby(["crop", "mandi"], sort=False)
    p = df["modal_price"]

    df["lag_1"] = p
    df["lag_7"] = g["modal_price"].shift(6)
    df["lag_14"] = g["modal_price"].shift(13)
    df["lag_30"] = g["modal_price"].shift(29)

    df["rolling_mean_7"] = g["modal_price"].transform(lambda s: s.rolling(7, min_periods=3).mean())
    df["rolling_std_7"] = g["modal_price"].transform(lambda s: s.rolling(7, min_periods=3).std()).fillna(0.0)
    df["rolling_mean_14"] = g["modal_price"].transform(lambda s: s.rolling(14, min_periods=5).mean())
    df["rolling_std_14"] = g["modal_price"].transform(lambda s: s.rolling(14, min_periods=5).std()).fillna(0.0)
    df["rolling_mean_30"] = g["modal_price"].transform(lambda s: s.rolling(30, min_periods=10).mean())
    df["rolling_std_30"] = g["modal_price"].transform(lambda s: s.rolling(30, min_periods=10).std()).fillna(0.0)

    df["price_diff_7"] = df["lag_1"] - df["lag_7"]
    df["price_diff_14"] = df["lag_1"] - df["lag_14"]
    df["price_spread"] = (df["max_price"] - df["min_price"]).fillna(0.0)

    df["month"] = df["date"].dt.month
    df["day_of_week"] = df["date"].dt.dayofweek
    df["day_of_year"] = df["date"].dt.dayofyear
    df["week_of_year"] = df["date"].dt.isocalendar().week.astype(int)

    # Target: modal price h trading reports ahead within the same (crop, mandi)
    df["target"] = g["modal_price"].shift(-horizon)
    df["target_date"] = g["date"].shift(-horizon)

    # Ensure target is reasonably close to horizon calendar days (filter multi-month reporting gaps)
    gap_days = (df["target_date"] - df["date"]).dt.days
    valid = (
        df["target"].notna()
        & df["lag_30"].notna()
        & (gap_days >= max(1, horizon // 2))
        & (gap_days <= horizon * 3)
    )
    out = df[valid].copy().reset_index(drop=True)

    for col in ["crop", "mandi", "district"]:
        out[col] = out[col].astype("category")

    return out


def train_all():
    config = load_config()
    models_dir = config["paths"]["models_dir"]
    reports_dir = config["paths"]["reports_dir"]
    os.makedirs(models_dir, exist_ok=True)
    os.makedirs(reports_dir, exist_ok=True)

    raw_df = load_karnataka_real_data()
    horizons = config["project"].get("horizons", [7, 14, 30])
    test_days = config.get("model", {}).get("test_horizon_days", 60)

    feature_cols = [
        "crop", "mandi", "district",
        "lag_1", "lag_7", "lag_14", "lag_30",
        "rolling_mean_7", "rolling_std_7",
        "rolling_mean_14", "rolling_std_14",
        "rolling_mean_30", "rolling_std_30",
        "price_diff_7", "price_diff_14", "price_spread",
        "month", "day_of_week", "day_of_year", "week_of_year",
    ]

    metrics_summary: List[Dict] = []

    for h in horizons:
        logger.info(f"=== Training LightGBM Quantile Forecaster: Horizon {h} Days ===")
        feats = build_features(raw_df, horizon=h)
        max_date = feats["date"].max()
        split_date = max_date - pd.Timedelta(days=test_days)

        train_df = feats[feats["date"] < split_date].sort_values("date").reset_index(drop=True)
        test_df = feats[feats["date"] >= split_date].sort_values("date").reset_index(drop=True)

        logger.info(
            f"Horizon {h}d: Train [{train_df['date'].min().date()}..{train_df['date'].max().date()}] ({len(train_df):,} rows) | "
            f"Test [{test_df['date'].min().date()}..{test_df['date'].max().date()}] ({len(test_df):,} rows)"
        )

        val_idx = int(len(train_df) * 0.85)
        X_train, y_train = train_df[feature_cols], train_df["target"]
        X_tr, y_tr = X_train.iloc[:val_idx], y_train.iloc[:val_idx]
        X_va, y_va = X_train.iloc[val_idx:], y_train.iloc[val_idx:]
        X_test, y_test = test_df[feature_cols], test_df["target"]

        # Baselines on test set
        pred_naive = test_df["lag_1"].values
        mae_naive = float(np.mean(np.abs(y_test.values - pred_naive)))
        mape_naive = float(np.mean(np.abs(y_test.values - pred_naive) / y_test.values) * 100)

        pred_ma = test_df["rolling_mean_7"].values
        mae_ma = float(np.mean(np.abs(y_test.values - pred_ma)))
        mape_ma = float(np.mean(np.abs(y_test.values - pred_ma) / y_test.values) * 100)

        val_preds = {}
        test_preds = {}
        for alpha in [0.10, 0.50, 0.90]:
            params = {
                "objective": "quantile",
                "alpha": alpha,
                "metric": "quantile",
                "boosting_type": "gbdt",
                "n_estimators": 300,
                "learning_rate": 0.05,
                "num_leaves": 63,
                "min_child_samples": 30,
                "subsample": 0.85,
                "colsample_bytree": 0.85,
                "random_state": 42,
                "verbose": -1,
                "n_jobs": -1,
            }
            reg = lgb.LGBMRegressor(**params)
            reg.fit(X_tr, y_tr)
            val_preds[alpha] = reg.predict(X_va)

            reg_full = lgb.LGBMRegressor(**params)
            reg_full.fit(X_train, y_train)
            test_preds[alpha] = reg_full.predict(X_test)

            model_path = os.path.join(models_dir, f"lgb_h{h}_q{int(alpha * 100)}.pkl")
            with open(model_path, "wb") as f:
                pickle.dump(reg_full, f)

        cqr_offset = calibrate_conformal_quantiles(y_va.values, val_preds[0.10], val_preds[0.90], target_coverage=0.80)
        with open(os.path.join(models_dir, f"cqr_offset_h{h}.pkl"), "wb") as f:
            pickle.dump(cqr_offset, f)
        with open(os.path.join(models_dir, f"features_h{h}.pkl"), "wb") as f:
            pickle.dump(feature_cols, f)

        p10, p50, p90 = fix_quantile_crossing(
            test_preds[0.10] - cqr_offset,
            test_preds[0.50],
            test_preds[0.90] + cqr_offset,
        )

        mae_lgb = float(np.mean(np.abs(y_test.values - p50)))
        mape_lgb = float(np.mean(np.abs(y_test.values - p50) / y_test.values) * 100)
        mean_pinball = (
            pinball_loss(y_test.values, p10, 0.10)
            + pinball_loss(y_test.values, p50, 0.50)
            + pinball_loss(y_test.values, p90, 0.90)
        ) / 3.0
        coverage = float(np.mean((y_test.values >= p10) & (y_test.values <= p90)) * 100)
        mean_width = float(np.mean(p90 - p10))

        logger.info(
            f"Horizon {h}d Results -> LightGBM MAE: Rs {mae_lgb:.2f} (MAPE {mape_lgb:.2f}%) | "
            f"Naive MAE: Rs {mae_naive:.2f} | 7d-MA MAE: Rs {mae_ma:.2f} | "
            f"Pinball: Rs {mean_pinball:.2f} | P10-P90 Coverage: {coverage:.1f}% | CQR Offset: Rs {cqr_offset:.2f}"
        )

        metrics_summary.append({
            "horizon": h,
            "train_rows": len(train_df),
            "test_rows": len(test_df),
            "mae_naive": round(mae_naive, 2),
            "mape_naive": round(mape_naive, 2),
            "mae_ma": round(mae_ma, 2),
            "mape_ma": round(mape_ma, 2),
            "mae_lgb": round(mae_lgb, 2),
            "mape_lgb": round(mape_lgb, 2),
            "pinball_loss": round(mean_pinball, 2),
            "coverage_pct": round(coverage, 2),
            "mean_interval_width": round(mean_width, 2),
            "cqr_offset": round(cqr_offset, 2),
        })

    # Update models/registry.json
    registry = {
        "version": "2.1.0",
        "last_updated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "status": "trained",
        "data_provenance": "real",
        "dataset": "archive/parquet/2022-2026.parquet (Karnataka) + panel.parquet",
        "date_range": f"{raw_df['date'].min().date()} to {raw_df['date'].max().date()}",
        "total_series_rows": int(len(raw_df)),
        "unique_crops": int(raw_df["crop"].nunique()),
        "unique_mandis": int(raw_df["mandi"].nunique()),
        "horizons": metrics_summary,
        "models": {
            f"h{m['horizon']}": {
                "q10": f"models/lgb_h{m['horizon']}_q10.pkl",
                "q50": f"models/lgb_h{m['horizon']}_q50.pkl",
                "q90": f"models/lgb_h{m['horizon']}_q90.pkl",
                "cqr_offset": f"models/cqr_offset_h{m['horizon']}.pkl",
            }
            for m in metrics_summary
        },
    }
    with open(os.path.join(models_dir, "registry.json"), "w", encoding="utf-8") as f:
        json.dump(registry, f, indent=2)

    # Write markdown evaluation report
    report_lines = [
        "# Price Forecaster Model Evaluation Report (Real Karnataka Data 2022–2026)\n",
        f"- **Dataset:** {registry['dataset']}",
        f"- **Date Range:** {registry['date_range']}",
        f"- **Coverage:** {registry['unique_crops']} crops across {registry['unique_mandis']} Karnataka mandis ({registry['total_series_rows']:,} daily records)\n",
        "| Horizon | Naive MAE (MAPE) | 7-Day MA MAE (MAPE) | **LightGBM P50 MAE (MAPE)** | Mean Pinball Loss | P10–P90 Coverage | Mean Interval Width |",
        "| :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for m in metrics_summary:
        report_lines.append(
            f"| **{m['horizon']} Days** | Rs {m['mae_naive']:.2f} ({m['mape_naive']:.1f}%) | "
            f"Rs {m['mae_ma']:.2f} ({m['mape_ma']:.1f}%) | "
            f"**Rs {m['mae_lgb']:.2f} ({m['mape_lgb']:.1f}%)** | "
            f"Rs {m['pinball_loss']:.2f} | {m['coverage_pct']:.1f}% | Rs {m['mean_interval_width']:.2f} |"
        )
    with open(os.path.join(reports_dir, "forecast_metrics_report.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(report_lines))

    logger.info("Training complete. Models saved in models/ and report written to reports/forecast_metrics_report.md.")


if __name__ == "__main__":
    train_all()
