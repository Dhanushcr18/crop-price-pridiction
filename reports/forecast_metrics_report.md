# Price Forecaster Model Evaluation Report (Real Karnataka Data 2022–2026)

- **Dataset:** archive/parquet/2022-2026.parquet (Karnataka) + panel.parquet
- **Date Range:** 2022-01-01 to 2026-11-11
- **Coverage:** 223 crops across 310 Karnataka mandis (563,161 daily records)

| Horizon | Naive MAE (MAPE) | 7-Day MA MAE (MAPE) | **LightGBM P50 MAE (MAPE)** | Mean Pinball Loss | P10–P90 Coverage | Mean Interval Width |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **7 Days** | Rs 1930.34 (35.5%) | Rs 1473.18 (29.1%) | **Rs 1366.28 (28.8%)** | Rs 428.09 | 69.4% | Rs 4745.91 |
| **14 Days** | Rs 2072.73 (37.1%) | Rs 1493.97 (31.2%) | **Rs 1298.90 (29.5%)** | Rs 494.14 | 57.8% | Rs 3342.62 |
| **30 Days** | Rs 2751.08 (34.2%) | Rs 2105.45 (31.9%) | **Rs 1671.55 (32.4%)** | Rs 528.88 | 52.2% | Rs 4335.41 |