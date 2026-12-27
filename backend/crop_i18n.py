"""Kannada, Hindi, and category metadata for Karnataka history commodities.

`data/master/crops.csv` contains 102 core crops. Additional commodities loaded
from `karnataka_history.parquet` (Agmarknet / data.gov.in naming conventions)
previously fell back to English `name_kn`/`name_hi` and `"Agricultural Commodity"`.
This module provides accurate localized names and categories for those crops.
"""

import re
from typing import Dict, Optional


def _normalize_key(name: str) -> str:
    """Normalize whitespace and punctuation for resilient crop lookup."""
    s = name.strip().lower()
    s = re.sub(r"\s*\(\s*", "(", s)
    s = re.sub(r"\s*\)\s*", ")", s)
    s = re.sub(r"\)+$", ")", s) if s.endswith("))") else s
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return s.strip()


# Tuple format: (name_kn, name_hi, category)
_EXTRA_CROPS_RAW: Dict[str, tuple] = {
    # Pulses & Dals
    "bengal gram (gram)(whole)": ("ಕಡಲೆಕಾಳು", "चना (साबुत)", "pulse"),
    "bengal gram(gram)(whole)": ("ಕಡಲೆಕಾಳು", "चना (साबुत)", "pulse"),
    "bengal gram dal (chana dal)": ("ಕಡಲೆ ಬೇಳೆ", "चना दाल", "pulse"),
    "bengal gram dal(chana dal)": ("ಕಡಲೆ ಬೇಳೆ", "चना दाल", "pulse"),
    "arhar (tur/red gram)(whole)": ("ತೊಗರಿ ಕಾಳು", "अरहर/तूर (साबुत)", "pulse"),
    "red gram/arhar/tur(whole)": ("ತೊಗರಿ ಕಾಳು", "अरहर/तूर (साबुत)", "pulse"),
    "arhar dal (tur dal)": ("ತೊಗರಿ ಬೇಳೆ", "अरहर/तूर दाल", "pulse"),
    "red gram split/arhar dal/tur dal": ("ತೊಗರಿ ಬೇಳೆ", "अरहर/तूर दाल", "pulse"),
    "green gram (moong)(whole)": ("ಹೆಸರು ಕಾಳು", "मूंग (साबुत)", "pulse"),
    "green gram(moong)(whole)": ("ಹೆಸರು ಕಾಳು", "मूंग (साबुत)", "pulse"),
    "green gram dal (moong dal)": ("ಹೆಸರು ಬೇಳೆ", "मूंग दाल", "pulse"),
    "green gram dal(moong dal)": ("ಹೆಸರು ಬೇಳೆ", "मूंग दाल", "pulse"),
    "black gram (urd beans)(whole)": ("ಉದ್ದಿನ ಕಾಳು", "उड़द (साबुत)", "pulse"),
    "black gram(urd beans)(whole)": ("ಉದ್ದಿನ ಕಾಳು", "उड़द (साबुत)", "pulse"),
    "black gram dal (urd dal)": ("ಉದ್ದಿನ ಬೇಳೆ", "उड़द दाल", "pulse"),
    "black gram dal(urd dal)": ("ಉದ್ದಿನ ಬೇಳೆ", "उड़द दाल", "pulse"),
    "kulthi (horse gram)": ("ಹುರುಳಿ ಕಾಳು", "कुलथी", "pulse"),
    "kulthi(horse gram)": ("ಹುರುಳಿ ಕಾಳು", "कुलथी", "pulse"),
    "cowpea (lobia/karamani)": ("ಅಲಸಂದೆ ಕಾಳು", "लोबिया", "pulse"),
    "cowpea(lobia/karamani)": ("ಅಲಸಂದೆ ಕಾಳು", "लोबिया", "pulse"),
    "avare dal": ("ಅವರೆ ಬೇಳೆ", "सेम दाल", "pulse"),
    "chennangi dal": ("ಚೆನ್ನಂಗಿ ಬೇಳೆ", "चेन्नांगी दाल", "pulse"),
    "moath dal": ("ಮೋತ್ ಬೇಳೆ", "मोठ दाल", "pulse"),
    "lentil(masur)(whole)": ("ಮಸೂರ್ ಕಾಳು", "मसूर (साबुत)", "pulse"),
    "lak(teora)": ("ಲಖ್ (ತೇಒರಾ) ಕಾಳು", "लाख (तेओरा)", "pulse"),
    "green avare(w)": ("ಹಸಿ ಅವರೆ", "हरी सेम", "pulse"),
    "chapparad avare": ("ಚಪ್ಪರದ ಅವರೆ", "चप्परद सेम", "pulse"),
    "thogrikai": ("ತೊಗರಿಕಾಯಿ", "तूर फली", "pulse"),

    # Cereals & Millets
    "ragi (finger millet)": ("ರಾಗಿ", "रागी", "cereal"),
    "ragi(finger millet)": ("ರಾಗಿ", "रागी", "cereal"),
    "jowar (sorghum)": ("ಜೋಳ", "ज्वार", "cereal"),
    "jowar(sorghum)": ("ಜೋಳ", "ज्वार", "cereal"),
    "paddy (dhan)(common)": ("ಭತ್ತ", "धान", "cereal"),
    "paddy (common)": ("ಭತ್ತ", "धान", "cereal"),
    "paddy(common)": ("ಭತ್ತ", "धान", "cereal"),
    "bajra (pearl millet/cumbu)": ("ಸಜ್ಜೆ", "बाजरा", "cereal"),
    "bajra(pearl millet/cumbu)": ("ಸಜ್ಜೆ", "बाजरा", "cereal"),
    "sajje": ("ಸಜ್ಜೆ", "बाजरा", "cereal"),
    "hybrid cumbu": ("ಹೈಬ್ರಿಡ್ ಸಜ್ಜೆ", "हाइब्रिड बाजरा", "cereal"),
    "t.v. cumbu": ("ಟಿ.ವಿ. ಸಜ್ಜೆ", "टी.वी. बाजरा", "cereal"),
    "foxtail millet (navane)": ("ನವಣೆ", "कंगनी (नवणे)", "cereal"),
    "foxtail millet(navane)": ("ನವಣೆ", "कंगनी (नवणे)", "cereal"),
    "same/savi": ("ಸಾಮೆ", "सांवा (सामे)", "cereal"),
    "millets": ("ಸಿರಿಧಾನ್ಯಗಳು", "मोटे अनाज (मिलेट्स)", "cereal"),
    "barley (jau)": ("ಬಾರ್ಲಿ (ಜವೆಗೋಧಿ)", "जौ", "cereal"),
    "beaten rice": ("ಅವಲಕ್ಕಿ", "पोहा", "cereal"),

    # Plantation & Commercial
    "coconut": ("ತೆಂಗಿನಕಾಯಿ", "नारियल", "plantation"),
    "arecanut (betelnut/supari)": ("ಅಡಿಕೆ", "सुपारी", "plantation"),
    "arecanut(betelnut/supari)": ("ಅಡಿಕೆ", "सुपारी", "plantation"),
    "cashewnuts": ("ಗೋಡಂಬಿ", "काजू", "plantation"),
    "gur (jaggery)": ("ಬೆಲ್ಲ", "गुड़", "other"),
    "gur(jaggery)": ("ಬೆಲ್ಲ", "गुड़", "other"),

    # Spices & Condiments
    "green chilli": ("ಹಸಿ ಮೆಣಸಿನಕಾಯಿ", "हरी मिर्च", "spice"),
    "chili red": ("ಒಣ ಮೆಣಸಿನಕಾಯಿ", "लाल मिर्च", "spice"),
    "ginger (green)": ("ಹಸಿ ಶುಂಠಿ", "अदरक (ताजा)", "spice"),
    "ginger(green)": ("ಹಸಿ ಶುಂಠಿ", "अदरक (ताजा)", "spice"),
    "ginger (dry)": ("ಒಣ ಶುಂಠಿ", "सोंठ (सूखी अदरक)", "spice"),
    "ginger(dry)": ("ಒಣ ಶುಂಠಿ", "सोंठ (सूखी अदरक)", "spice"),
    "black pepper": ("ಕಾಳು ಮೆಣಸು", "काली मिर्च", "spice"),
    "corriander seed": ("ಧನಿಯಾ ಬೀಜ", "धनिया बीज", "spice"),
    "turmeric": ("ಅರಿಶಿನ", "हल्दी", "spice"),
    "cummin seed (jeera)": ("ಜೀರಿಗೆ", "जीरा", "spice"),

    # Oilseeds
    "soyabean": ("ಸೋಯಾಬೀನ್", "सोयाबीन", "oilseed"),
    "ground nut seed": ("ಶೇಂಗಾ ಬೀಜ (ಕಡಲೆಕಾಯಿ)", "मूंगफली बीज", "oilseed"),
    "sesamum (sesame,gingelly,til)": ("ಎಳ್ಳು", "तिल", "oilseed"),
    "sesamum(sesame,gingelly,til)": ("ಎಳ್ಳು", "तिल", "oilseed"),
    "castor seed": ("ಹರಳು ಬೀಜ", "अरंडी बीज", "oilseed"),
    "sunflower/sunflower seed": ("ಸೂರ್ಯಕಾಂತಿ ಬೀಜ", "सूरजमुखी बीज", "oilseed"),
    "honge seed": ("ಹೊಂಗೆ ಬೀಜ", "करंज (होंगे) बीज", "oilseed"),
    "neem seed": ("ಬೇವಿನ ಬೀಜ", "नीम बीज", "oilseed"),
    "cotton seed": ("ಹತ್ತಿ ಬೀಜ", "कपास बीज (बिनौला)", "oilseed"),
    "niger seed (ramtil)": ("ಹುಚ್ಚೆಳ್ಳು", "रामतिल", "oilseed"),
    "gurellu": ("ಗುರೆಳ್ಳು (ಹುಚ್ಚೆಳ್ಳು)", "रामतिल", "oilseed"),
    "linseed": ("ಅಗಸೆ ಬೀಜ", "अलसी", "oilseed"),
    "hippe seed": ("ಹಿಪ್ಪೆ ಬೀಜ", "महुआ (हिप्पे) बीज", "oilseed"),

    # Vegetables
    "cucumbar (kheera)": ("ಸೌತೆಕಾಯಿ", "खीरा", "vegetable"),
    "cucumbar(kheera)": ("ಸೌತೆಕಾಯಿ", "खीरा", "vegetable"),
    "ridgeguard (tori)": ("ಹೀರೆಕಾಯಿ", "तोरई", "vegetable"),
    "ridgeguard(tori)": ("ಹೀರೆಕಾಯಿ", "तोरई", "vegetable"),
    "drumstick": ("ನುಗ್ಗೆಕಾಯಿ", "सहजन (मुनगा)", "vegetable"),
    "bhindi (ladies finger)": ("ಬೆಂಡೆಕಾಯಿ", "भिंडी", "vegetable"),
    "seemebadnekai": ("ಸೀಮೆಬದನೆಕಾಯಿ", "चायोटे (सीमे बदनेकाई)", "vegetable"),
    "ashgourd": ("ಬೂದುಗುಂಬಳಕಾಯಿ", "पेठा कद्दू", "vegetable"),
    "suvarna gadde": ("ಸುವರ್ಣಗಡ್ಡೆ", "सूरन (जिमीकंद)", "vegetable"),
    "elephant yam (suran)": ("ಸುವರ್ಣಗಡ್ಡೆ", "सूरन (जिमीकंद)", "vegetable"),
    "elephant yam (suran)/amorphophallus": ("ಸುವರ್ಣಗಡ್ಡೆ", "सूरन (जिमीकंद)", "vegetable"),
    "elephant yam(suran)/amorphophallus": ("ಸುವರ್ಣಗಡ್ಡೆ", "सूरन (जिमीकंद)", "vegetable"),
    "coriander (leaves)": ("ಕೊತ್ತಂಬರಿ ಸೊಪ್ಪು", "हरा धनिया", "vegetable"),
    "coriander(leaves)": ("ಕೊತ್ತಂಬರಿ ಸೊಪ್ಪು", "हरा धनिया", "vegetable"),
    "alsandikai": ("ಅಲಸಂದೆಕಾಯಿ", "लोबिया फली", "vegetable"),
    "cowpea (veg)": ("ಅಲಸಂದೆಕಾಯಿ", "लोबिया फली", "vegetable"),
    "cowpea(veg)": ("ಅಲಸಂದೆಕಾಯಿ", "लोबिया फली", "vegetable"),
    "leafy vegetable": ("ಸೊಪ್ಪು ತರಕಾರಿ", "पत्तेदार सब्जी", "vegetable"),
    "methi (leaves)": ("ಮೆಂತ್ಯ ಸೊಪ್ಪು", "मेथी पत्ता", "vegetable"),
    "maragensu": ("ಮರಗೆಣಸು", "टेपियोका (कसावा)", "vegetable"),
    "duster beans": ("ಗೋರಿಕಾಯಿ", "ग्वार फली", "vegetable"),

    # Fruits
    "banana - green": ("ಬಾಳೆಕಾಯಿ", "कच्चा केला", "fruit"),
    "lime": ("ನಿಂಬೆಹಣ್ಣು", "नींबू", "fruit"),
    "pomegranate": ("ದಾಳಿಂಬೆ", "अनार", "fruit"),
    "pineapple": ("ಅನಾನಸ್", "अनानास", "fruit"),
    "karbuja (musk melon)": ("ಖರಬೂಜ ಹಣ್ಣು", "खरबूजा", "fruit"),
    "karbuja(musk melon)": ("ಖರಬೂಜ ಹಣ್ಣು", "खरबूजा", "fruit"),
    "mousambi (sweet lime)": ("ಮೂಸಂಬಿ", "मौसमी", "fruit"),
    "mousambi(sweet lime)": ("ಮೂಸಂಬಿ", "मौसमी", "fruit"),
    "jack fruit": ("ಹಲಸಿನ ಹಣ್ಣು", "कटहल", "fruit"),
    "chikoos(sapota)": ("ಸಪೋಟ (ಚಿಕ್ಕು)", "चीकू (सपोटा)", "fruit"),
    "seetapal": ("ಸೀತಾಫಲ", "सीताफल", "fruit"),
    "borehannu": ("ಬೋರೆ ಹಣ್ಣು", "बेर", "fruit"),
    "marasebu": ("ಮರಸೇಬು (ಪಿಯರ್)", "नाशपाती", "fruit"),
    "mango (raw-ripe)": ("ಮಾವಿನಹಣ್ಣು", "आम", "fruit"),

    # Flowers, Livestock & Others
    "chrysanthemum (loose)": ("ಸೇವಂತಿಗೆ ಹೂವು", "गुलदाउदी (खुला)", "other"),
    "chrysanthemum(loose)": ("ಸೇವಂತಿಗೆ ಹೂವು", "गुलदाउदी (खुला)", "other"),
    "marigold (calcutta)": ("ಚೆಂಡು ಹೂವು", "गेंदा फूल", "other"),
    "marigold(calcutta)": ("ಚೆಂಡು ಹೂವು", "गेंदा फूल", "other"),
    "rose (loose))": ("ಗುಲಾಬಿ ಹೂವು", "गुलाब (खुला)", "other"),
    "rose(loose))": ("ಗುಲಾಬಿ ಹೂವು", "गुलाब (खुला)", "other"),
    "soapnut (antawala/retha)": ("ಅಂಟುವಾಳ ಕಾಯಿ", "रीठा", "other"),
    "soapnut(antawala/retha)": ("ಅಂಟುವಾಳ ಕಾಯಿ", "रीठा", "other"),
    "antawala": ("ಅಂಟುವಾಳ ಕಾಯಿ", "रीठा", "other"),
    "sheep": ("ಕುರಿ", "भेड़", "other"),
    "goat": ("ಮೇಕೆ", "बकरी", "other"),
    "she goat": ("ಹೆಣ್ಣು ಮೇಕೆ", "मादा बकरी", "other"),
    "ram": ("ಟಗರು", "भेड़ा (नर)", "other"),
    "cow": ("ಹಸು", "गाय", "other"),
    "ox": ("ಎತ್ತು", "बैल", "other"),
    "bull": ("ಹೋರಿ", "सांड", "other"),
    "bullar": ("ಹೋರಿ (ಬುಲ್ಲರ್)", "बैल (बुलर)", "other"),
    "she buffalo": ("ಎಮ್ಮೆ", "भैंस", "other"),
    "he buffalo": ("ಕೋಣ", "भैंसा", "other"),
    "calf": ("ಕರು", "बछड़ा", "other"),
    "wood": ("ಸೌದೆ (ಮರ)", "लकड़ी", "other"),
    "buttery": ("ಬಟರ್‌ಫ್ರೂಟ್", "बटरफ्रूट", "fruit"),
}

_NORMALIZED_EXTRA_CROPS: Dict[str, tuple] = {
    _normalize_key(k): v for k, v in _EXTRA_CROPS_RAW.items()
}


def get_extra_crop_i18n(name_en: str) -> Optional[Dict[str, str]]:
    """Return localized Kannada/Hindi names and normalized category for a crop."""
    raw = name_en.strip().lower()
    entry = _EXTRA_CROPS_RAW.get(raw)
    if entry is None:
        entry = _NORMALIZED_EXTRA_CROPS.get(_normalize_key(name_en))
    if entry is None:
        return None
    name_kn, name_hi, category = entry
    return {
        "name_kn": name_kn,
        "name_hi": name_hi,
        "category": category,
    }
