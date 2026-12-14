use axum::{
    extract::Path,
    http::{header, HeaderValue, StatusCode},
    response::IntoResponse,
    Json,
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocaleDescriptor {
    pub code: &'static str,
    pub native_name: &'static str,
    pub english_name: &'static str,
    pub dir: &'static str,
    pub region: &'static str,
    pub pack_url: String,
    pub willow_path: String,
}

struct LocaleSeed {
    code: &'static str,
    native_name: &'static str,
    english_name: &'static str,
    dir: &'static str,
    region: &'static str,
    nav_desk: &'static str,
    nav_dear_world: &'static str,
    nav_docs: &'static str,
    nav_profile: &'static str,
    nav_preferences: &'static str,
    nav_sign_out: &'static str,
    ui_lang_label: &'static str,
    input_lang_label: &'static str,
    live_sync_label: &'static str,
    profile_title: &'static str,
    preferences_title: &'static str,
    notifications_title: &'static str,
    save_label: &'static str,
}

const LOCALES: &[LocaleSeed] = &[
    LocaleSeed {
        code: "en",
        native_name: "English",
        english_name: "English",
        dir: "ltr",
        region: "Global",
        nav_desk: "Desk",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Profile",
        nav_preferences: "Preferences",
        nav_sign_out: "Sign out",
        ui_lang_label: "App Language",
        input_lang_label: "Writing Input",
        live_sync_label: "Live",
        profile_title: "Profile",
        preferences_title: "Preferences",
        notifications_title: "Notifications",
        save_label: "Save changes",
    },
    LocaleSeed {
        code: "de",
        native_name: "Deutsch",
        english_name: "German",
        dir: "ltr",
        region: "Europe",
        nav_desk: "Schreibtisch",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Profil",
        nav_preferences: "Präferenzen",
        nav_sign_out: "Abmelden",
        ui_lang_label: "App-Sprache",
        input_lang_label: "Eingabesprache",
        live_sync_label: "Echtzeit",
        profile_title: "Profil",
        preferences_title: "Präferenzen",
        notifications_title: "Benachrichtigungen",
        save_label: "Änderungen speichern",
    },
    LocaleSeed {
        code: "pl",
        native_name: "Polski",
        english_name: "Polish",
        dir: "ltr",
        region: "Europe",
        nav_desk: "Biurko",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Profil",
        nav_preferences: "Preferencje",
        nav_sign_out: "Wyloguj się",
        ui_lang_label: "Język aplikacji",
        input_lang_label: "Język pisania",
        live_sync_label: "Na żywo",
        profile_title: "Profil",
        preferences_title: "Preferencje",
        notifications_title: "Powiadomienia",
        save_label: "Zapisz zmiany",
    },
    LocaleSeed {
        code: "fr",
        native_name: "Français",
        english_name: "French",
        dir: "ltr",
        region: "Europe",
        nav_desk: "Bureau",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Profil",
        nav_preferences: "Préférences",
        nav_sign_out: "Se déconnecter",
        ui_lang_label: "Langue de l'interface",
        input_lang_label: "Langue de saisie",
        live_sync_label: "En direct",
        profile_title: "Profil",
        preferences_title: "Préférences",
        notifications_title: "Notifications",
        save_label: "Enregistrer",
    },
    LocaleSeed {
        code: "es",
        native_name: "Español",
        english_name: "Spanish",
        dir: "ltr",
        region: "Europe & Americas",
        nav_desk: "Escritorio",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Perfil",
        nav_preferences: "Preferencias",
        nav_sign_out: "Cerrar sesión",
        ui_lang_label: "Idioma de la app",
        input_lang_label: "Idioma de escritura",
        live_sync_label: "En vivo",
        profile_title: "Perfil",
        preferences_title: "Preferencias",
        notifications_title: "Notificaciones",
        save_label: "Guardar cambios",
    },
    LocaleSeed {
        code: "it",
        native_name: "Italiano",
        english_name: "Italian",
        dir: "ltr",
        region: "Europe",
        nav_desk: "Scrivania",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Profilo",
        nav_preferences: "Preferenze",
        nav_sign_out: "Esci",
        ui_lang_label: "Lingua app",
        input_lang_label: "Lingua di scrittura",
        live_sync_label: "Dal vivo",
        profile_title: "Profilo",
        preferences_title: "Preferenze",
        notifications_title: "Notifiche",
        save_label: "Salva modifiche",
    },
    LocaleSeed {
        code: "nl",
        native_name: "Nederlands",
        english_name: "Dutch",
        dir: "ltr",
        region: "Europe",
        nav_desk: "Bureau",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Profiel",
        nav_preferences: "Voorkeuren",
        nav_sign_out: "Uitloggen",
        ui_lang_label: "App-taal",
        input_lang_label: "Invoertaal",
        live_sync_label: "Live",
        profile_title: "Profiel",
        preferences_title: "Voorkeuren",
        notifications_title: "Meldingen",
        save_label: "Wijzigingen opslaan",
    },
    LocaleSeed {
        code: "pt",
        native_name: "Português",
        english_name: "Portuguese",
        dir: "ltr",
        region: "Europe & Americas",
        nav_desk: "Mesa",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Perfil",
        nav_preferences: "Preferências",
        nav_sign_out: "Sair",
        ui_lang_label: "Idioma do app",
        input_lang_label: "Idioma de escrita",
        live_sync_label: "Ao vivo",
        profile_title: "Perfil",
        preferences_title: "Preferências",
        notifications_title: "Notificações",
        save_label: "Salvar alterações",
    },
    LocaleSeed {
        code: "hu",
        native_name: "Magyar",
        english_name: "Hungarian",
        dir: "ltr",
        region: "Europe",
        nav_desk: "Íróasztal",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Profil",
        nav_preferences: "Preferenciák",
        nav_sign_out: "Kijelentkezés",
        ui_lang_label: "Alkalmazás nyelve",
        input_lang_label: "Beviteli nyelv",
        live_sync_label: "Élő",
        profile_title: "Profil",
        preferences_title: "Preferenciák",
        notifications_title: "Értesítések",
        save_label: "Módosítások mentése",
    },
    LocaleSeed {
        code: "ro",
        native_name: "Română",
        english_name: "Romanian",
        dir: "ltr",
        region: "Europe",
        nav_desk: "Birou",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Profil",
        nav_preferences: "Preferințe",
        nav_sign_out: "Deconectare",
        ui_lang_label: "Limba aplicației",
        input_lang_label: "Limba de scriere",
        live_sync_label: "În direct",
        profile_title: "Profil",
        preferences_title: "Preferințe",
        notifications_title: "Notificări",
        save_label: "Salvează modificările",
    },
    LocaleSeed {
        code: "uk",
        native_name: "Українська",
        english_name: "Ukrainian",
        dir: "ltr",
        region: "Europe",
        nav_desk: "Стіл",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Профіль",
        nav_preferences: "Вподобання",
        nav_sign_out: "Вийти",
        ui_lang_label: "Мова інтерфейсу",
        input_lang_label: "Мова введення",
        live_sync_label: "Наживо",
        profile_title: "Профіль",
        preferences_title: "Вподобання",
        notifications_title: "Сповіщення",
        save_label: "Зберегти зміни",
    },
    LocaleSeed {
        code: "ru",
        native_name: "Русский",
        english_name: "Russian",
        dir: "ltr",
        region: "Europe & Eurasia",
        nav_desk: "Стол",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Профиль",
        nav_preferences: "Предпочтения",
        nav_sign_out: "Выйти",
        ui_lang_label: "Язык интерфейса",
        input_lang_label: "Язык ввода",
        live_sync_label: "В реальном времени",
        profile_title: "Профиль",
        preferences_title: "Предпочтения",
        notifications_title: "Уведомления",
        save_label: "Сохранить изменения",
    },
    LocaleSeed {
        code: "sr",
        native_name: "Српски",
        english_name: "Serbian",
        dir: "ltr",
        region: "Europe",
        nav_desk: "Радни сто",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Профил",
        nav_preferences: "Преференције",
        nav_sign_out: "Одјави се",
        ui_lang_label: "Језик апликације",
        input_lang_label: "Језик писања",
        live_sync_label: "Уживо",
        profile_title: "Профил",
        preferences_title: "Преференције",
        notifications_title: "Обавештења",
        save_label: "Сачувај измене",
    },
    LocaleSeed {
        code: "el",
        native_name: "Ελληνικά",
        english_name: "Greek",
        dir: "ltr",
        region: "Europe",
        nav_desk: "Γραφείο",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Προφίλ",
        nav_preferences: "Προτιμήσεις",
        nav_sign_out: "Αποσύνδεση",
        ui_lang_label: "Γλώσσα εφαρμογής",
        input_lang_label: "Γλώσσα γραφής",
        live_sync_label: "Ζωντανά",
        profile_title: "Προφίλ",
        preferences_title: "Προτιμήσεις",
        notifications_title: "Ειδοποιήσεις",
        save_label: "Αποθήκευση αλλαγών",
    },
    LocaleSeed {
        code: "ar",
        native_name: "العربية",
        english_name: "Arabic",
        dir: "rtl",
        region: "MENA",
        nav_desk: "المكتب",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "الملف الشخصي",
        nav_preferences: "التفضيلات",
        nav_sign_out: "تسجيل الخروج",
        ui_lang_label: "لغة التطبيق",
        input_lang_label: "لغة الكتابة",
        live_sync_label: "مباشر",
        profile_title: "الملف الشخصي",
        preferences_title: "التفضيلات",
        notifications_title: "الإشعارات",
        save_label: "حفظ التغييرات",
    },
    LocaleSeed {
        code: "he",
        native_name: "עברית",
        english_name: "Hebrew",
        dir: "rtl",
        region: "MENA",
        nav_desk: "שולחן כתיבה",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "פרופיל",
        nav_preferences: "העדפות",
        nav_sign_out: "התנתקות",
        ui_lang_label: "שפת הממשק",
        input_lang_label: "שפת כתיבה",
        live_sync_label: "חי",
        profile_title: "פרופיל",
        preferences_title: "העדפות",
        notifications_title: "התראות",
        save_label: "שמור שינויים",
    },
    LocaleSeed {
        code: "fa",
        native_name: "فارسی",
        english_name: "Persian",
        dir: "rtl",
        region: "MENA",
        nav_desk: "میز کار",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "نمایه",
        nav_preferences: "تنظیمات",
        nav_sign_out: "خروج",
        ui_lang_label: "زبان برنامه",
        input_lang_label: "زبان نوشتار",
        live_sync_label: "زنده",
        profile_title: "نمایه",
        preferences_title: "تنظیمات",
        notifications_title: "اعلان‌ها",
        save_label: "ذخیره تغییرات",
    },
    LocaleSeed {
        code: "zh-Hans",
        native_name: "简体中文",
        english_name: "Chinese (Simplified)",
        dir: "ltr",
        region: "East Asia",
        nav_desk: "书桌",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "个人资料",
        nav_preferences: "偏好设置",
        nav_sign_out: "退出登录",
        ui_lang_label: "界面语言",
        input_lang_label: "输入语言",
        live_sync_label: "实时",
        profile_title: "个人资料",
        preferences_title: "偏好设置",
        notifications_title: "通知",
        save_label: "保存更改",
    },
    LocaleSeed {
        code: "zh-Hant",
        native_name: "繁體中文",
        english_name: "Chinese (Traditional)",
        dir: "ltr",
        region: "East Asia",
        nav_desk: "書桌",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "個人檔案",
        nav_preferences: "偏好設定",
        nav_sign_out: "登出",
        ui_lang_label: "介面語言",
        input_lang_label: "輸入語言",
        live_sync_label: "即時",
        profile_title: "個人檔案",
        preferences_title: "偏好設定",
        notifications_title: "通知",
        save_label: "儲存變更",
    },
    LocaleSeed {
        code: "hi",
        native_name: "हिन्दी",
        english_name: "Hindi",
        dir: "ltr",
        region: "South Asia",
        nav_desk: "डेस्क",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "प्रोफ़ाइल",
        nav_preferences: "प्राथमिकताएँ",
        nav_sign_out: "साइन आउट",
        ui_lang_label: "ऐप भाषा",
        input_lang_label: "लेखन भाषा",
        live_sync_label: "लाइव",
        profile_title: "प्रोफ़ाइल",
        preferences_title: "प्राथमिकताएँ",
        notifications_title: "सूचनाएँ",
        save_label: "बदलाव सहेजें",
    },
    LocaleSeed {
        code: "bn",
        native_name: "বাংলা",
        english_name: "Bengali",
        dir: "ltr",
        region: "South Asia",
        nav_desk: "ডেস্ক",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "প্রোফাইল",
        nav_preferences: "পছন্দসমূহ",
        nav_sign_out: "সাইন আউট",
        ui_lang_label: "অ্যাপের ভাষা",
        input_lang_label: "লেখার ভাষা",
        live_sync_label: "লাইভ",
        profile_title: "প্রোফাইল",
        preferences_title: "পছন্দসমূহ",
        notifications_title: "বিজ্ঞপ্তি",
        save_label: "পরিবর্তন সংরক্ষণ",
    },
    LocaleSeed {
        code: "mr",
        native_name: "मराठी",
        english_name: "Marathi",
        dir: "ltr",
        region: "South Asia",
        nav_desk: "डेस्क",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "प्रोफाइल",
        nav_preferences: "प्राधान्ये",
        nav_sign_out: "साइन आउट",
        ui_lang_label: "अॅप भाषा",
        input_lang_label: "लेखन भाषा",
        live_sync_label: "लाइव्ह",
        profile_title: "प्रोफाइल",
        preferences_title: "प्राधान्ये",
        notifications_title: "सूचना",
        save_label: "बदल जतन करा",
    },
    LocaleSeed {
        code: "te",
        native_name: "తెలుగు",
        english_name: "Telugu",
        dir: "ltr",
        region: "South Asia",
        nav_desk: "డెస్క్",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "ప్రొఫైల్",
        nav_preferences: "ప్రాధాన్యతలు",
        nav_sign_out: "సైన్ అవుట్",
        ui_lang_label: "యాప్ భాష",
        input_lang_label: "రచన భాష",
        live_sync_label: "లైవ్",
        profile_title: "ప్రొఫైల్",
        preferences_title: "ప్రాధాన్యతలు",
        notifications_title: "నోటిఫికేషన్లు",
        save_label: "మార్పులను సేవ్ చేయండి",
    },
    LocaleSeed {
        code: "ta",
        native_name: "தமிழ்",
        english_name: "Tamil",
        dir: "ltr",
        region: "South Asia",
        nav_desk: "மேசை",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "சுயவிவரம்",
        nav_preferences: "விருப்பத்தேர்வுகள்",
        nav_sign_out: "வெளியேறு",
        ui_lang_label: "பயன்பாட்டு மொழி",
        input_lang_label: "எழுத்து மொழி",
        live_sync_label: "நேரலை",
        profile_title: "சுயவிவரம்",
        preferences_title: "விருப்பத்தேர்வுகள்",
        notifications_title: "அறிவிப்புகள்",
        save_label: "மாற்றங்களைச் சேமி",
    },
    LocaleSeed {
        code: "sw",
        native_name: "Kiswahili",
        english_name: "Swahili",
        dir: "ltr",
        region: "Africa",
        nav_desk: "Dawati",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Wasifu",
        nav_preferences: "Mapendeleo",
        nav_sign_out: "Toka",
        ui_lang_label: "Lugha ya Programu",
        input_lang_label: "Lugha ya Kuandika",
        live_sync_label: "Moja kwa moja",
        profile_title: "Wasifu",
        preferences_title: "Mapendeleo",
        notifications_title: "Arifa",
        save_label: "Hifadhi mabadiliko",
    },
    LocaleSeed {
        code: "ha",
        native_name: "Hausa",
        english_name: "Hausa",
        dir: "ltr",
        region: "Africa",
        nav_desk: "Tebur",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Bayanan Kaina",
        nav_preferences: "Abubuwan da aka fi so",
        nav_sign_out: "Fita",
        ui_lang_label: "Harshen Manhaja",
        input_lang_label: "Harshen Rubutu",
        live_sync_label: "Kai tsaye",
        profile_title: "Bayanan Kaina",
        preferences_title: "Abubuwan da aka fi so",
        notifications_title: "Sanarwa",
        save_label: "Ajiye sauye-sauye",
    },
    LocaleSeed {
        code: "yo",
        native_name: "Yorùbá",
        english_name: "Yoruba",
        dir: "ltr",
        region: "Africa",
        nav_desk: "Tábìlì",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Àpèjúwe Mi",
        nav_preferences: "Àwọn ohun ààyò",
        nav_sign_out: "Jáde",
        ui_lang_label: "Èdè Àpù",
        input_lang_label: "Èdè Ìkọ̀wé",
        live_sync_label: "Lẹ́sẹ̀kẹsẹ̀",
        profile_title: "Àpèjúwe Mi",
        preferences_title: "Àwọn ohun ààyò",
        notifications_title: "Àwọn Ìfitónilétí",
        save_label: "Fipamọ́",
    },
    LocaleSeed {
        code: "ig",
        native_name: "Igbo",
        english_name: "Igbo",
        dir: "ltr",
        region: "Africa",
        nav_desk: "Teebụl",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Profaịlụ",
        nav_preferences: "Mmasị",
        nav_sign_out: "Pụọ",
        ui_lang_label: "Asụsụ Ngwa",
        input_lang_label: "Asụsụ Ndetu",
        live_sync_label: "Ndụ",
        profile_title: "Profaịlụ",
        preferences_title: "Mmasị",
        notifications_title: "Ọkwa",
        save_label: "Chekwaa mgbanwe",
    },
    LocaleSeed {
        code: "am",
        native_name: "አማርኛ",
        english_name: "Amharic",
        dir: "ltr",
        region: "Africa",
        nav_desk: "ጠረጴዛ",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "መገለጫ",
        nav_preferences: "ምርጫዎች",
        nav_sign_out: "ውጣ",
        ui_lang_label: "የመተግበሪያ ቋንቋ",
        input_lang_label: "የጽሑፍ ቋንቋ",
        live_sync_label: "ቀጥታ",
        profile_title: "መገለጫ",
        preferences_title: "ምርጫዎች",
        notifications_title: "ማሳወቂያዎች",
        save_label: "ለውጦችን አስቀምጥ",
    },
    LocaleSeed {
        code: "zu",
        native_name: "isiZulu",
        english_name: "Zulu",
        dir: "ltr",
        region: "Africa",
        nav_desk: "Idesika",
        nav_dear_world: "Dear World",
        nav_docs: "Admin Services",
        nav_profile: "Iphrofayela",
        nav_preferences: "Okuncamelayo",
        nav_sign_out: "Phuma",
        ui_lang_label: "Ulimi Lohlelo",
        input_lang_label: "Ulimi Lokubhala",
        live_sync_label: "Bukhoma",
        profile_title: "Iphrofayela",
        preferences_title: "Okuncamelayo",
        notifications_title: "Izaziso",
        save_label: "Londoloza izshintsho",
    },
];

pub fn catalog_list() -> Vec<LocaleDescriptor> {
    LOCALES
        .iter()
        .map(|l| LocaleDescriptor {
            code: l.code,
            native_name: l.native_name,
            english_name: l.english_name,
            dir: l.dir,
            region: l.region,
            pack_url: format!("/api/i18n/{}.ftl", l.code),
            willow_path: format!("/public/i18n/{}.ftl", l.code),
        })
        .collect()
}

pub fn is_supported_locale(code: &str) -> bool {
    let trimmed = code.trim();
    LOCALES.iter().any(|l| l.code == trimmed)
}

pub fn direction_for_locale(code: &str) -> &'static str {
    let trimmed = code.trim();
    LOCALES
        .iter()
        .find(|l| l.code == trimmed)
        .map(|l| l.dir)
        .unwrap_or("ltr")
}

fn extended_ui_block(code: &str) -> &'static str {
    match code {
        "pl" => "\
nav-sign-in = Zaloguj się\n\
nav-toggle-menu = Przełącz menu nawigacji\n\
nav-privacy = Polityka prywatności\n\
nav-terms = Warunki korzystania z usługi\n\
live-connection-title = Globalne połączenie strumienia czasu rzeczywistego\n\
ui-lang-aria = Język interfejsu aplikacji\n\
input-lang-aria = Język wprowadzania tekstu\n\
notifications-aria = Powiadomienia\n\
switch-persona = Zmień personę\n\
create-personas-prompt = Utwórz persony w swoim profilu\n\
default-persona-label = Domyślna persona\n\
active-badge = Aktywna\n\
mark-all-read = Oznacz wszystkie jako przeczytane\n\
mark-read = Oznacz jako przeczytane\n\
no-notifications = Brak powiadomień.\n\
refresh-label = Odśwież\n\
cancel-label = Anuluj\n\
dismiss-label = Zamknij\n\
save-changes-short = Zapisz\n\
confirm-label = Potwierdź\n\
copy-text-label = Kopiuj tekst\n\
pen-name-label = Pseudonim:\n\
pending-did-label = Oczekujące did:peer\n\
workspace-desc = Twoje biurko pisarskie trzyma wszystko, nad czym pracujesz, pod ręką — niezależnie od tego, czy tworzysz pierwsze opowiadanie do szkoły, wymyślasz postacie ze znajomymi, czy piszesz wiersze w pojedynkę. Każda postać, oś czasu, scena i komentarz pozostają przypisane do Twojego pseudonimu, więc możesz swobodnie dzielić się pomysłami, uczyć się razem i mieć pewność, że Twoje teksty zawsze należą do Ciebie.\n\
btn-profile-billing = Profil, persony i rozliczenia\n\
btn-connected-apps = Połączone aplikacje i Dokumenty Google\n\
btn-open-cms = Otwórz MADR Docs CMS\n\
workspace-key-label = Aktywny klucz obszaru roboczego persony (did:peer)\n\
choose-image-btn = Wybierz zdjęcie profilowe\n\
persona-choose-avatar-btn = Wybierz zdjęcie persony\n\
desk-start-eyebrow = Rozpocznij nowy projekt\n\
desk-start-title = Co chcesz dzisiaj napisać?\n\
desk-starter-novel-hint = Gotowe na półce: Konspekt fabuły · Karty postaci · Szkic 1. rozdziału · Oś czasu świata.\n\
desk-starter-article-hint = Gotowe na półce: Teza otwierająca · Konspekt sekcji · Notatki źródłowe · Szkic eseju.\n\
desk-starter-short-hint = Gotowe na półce: Haczyk otwarcia · Punkt zwrotny · Scena postaci · Szkic opowiadania.\n\
desk-starter-script-hint = Gotowe na półce: Nagłówek sceny · Obsada i głosy · Plan scen · Strony scenariusza.\n\
desk-starter-poetry-hint = Gotowe na półce: Szkic strofy · Notatki rytmu · Kolejność w tomiku · Dedykacja autora.\n\
desk-blocks-eyebrow = Elementy składowe historii\n\
desk-blocks-title = Twoja półka z elementami opowieści\n\
desk-block-chars-title = Postacie\n\
desk-block-chars-desc = Zbieraj bohaterów, rywali i ich historie — możesz nawet zaprosić postać znajomego do wspólnej sceny z czytelnym przypisaniem autorstwa.\n\
desk-block-plots-title = Wątki i fabuła\n\
desk-block-plots-desc = Rozpisuj punkty zwrotne, rozdziały i niespodzianki, aby opowieść płynęła gładko od początku do finału.\n\
desk-block-timelines-title = Osie czasu\n\
desk-block-timelines-desc = Układaj, co wydarzyło się najpierw, co potem, a co przed laty — idealne przy kryminałach, trylogiach i projektach szkolnych.\n\
desk-block-themes-title = Motywy i tematy\n\
desk-block-themes-desc = Zapisuj główne pytania, nastrój i motywy przewodnie historii, aby cały zespół pisał w jednym tonie.\n\
desk-scratchpad-eyebrow = Brudnopis\n\
desk-scratchpad-label = Szybki notatnik pomysłów\n\
desk-scratchpad-title = Zapisz szybki pomysł\n\
desk-note-title-label = Roboczy tytuł lub temat\n\
desk-note-title-ph = np. Deszcz na schodach biblioteki...\n\
desk-note-body-label = Pierwsze zdania lub szkic sceny\n\
desk-note-body-ph = Zapisz kilka zdań, sprawdź dialog albo przełącz język pisania powyżej...\n\
desk-note-keep-btn = Przypnij pomysł na biurku\n\
desk-note-clear-btn = Wyczyść\n\
desk-note-pinned-msg = Pomysł przypięty na Twoim biurku na czas tej sesji\n\
guides-eyebrow = Dear World · Przewodniki użytkownika\n\
guides-sidebar-title = Pierwsze kroki\n\
guides-sidebar-sub = Przewodniki krok po kroku dla uczniów i studentów odkrywających wspólne pisanie w ExoNovel.\n\
guides-open-desk-btn = Przejdź do Biurka\n\
guides-signin-btn = Zaloguj się, aby zacząć pisać\n\
guides-loading = Otwieranie przewodnika Dear World...\n\
guides-empty = Wybierz rozdział przewodnika z listy, aby zacząć.\n\
toast-did-copied = Skopiowano ID did:peer\n\
toast-switched-persona = Przełączono personę\n\
oauth-connected-google = Pomyślnie połączono Dysk i Dokumenty Google.\n\
theme-system-label = Motyw systemowy\n\
theme-light-label = Jasny motyw\n\
theme-dark-label = Ciemny motyw\n\
fullscreen-enter-label = Pełny ekran\n\
fullscreen-exit-label = Wyjdź z pełnego ekranu\n\
fullscreen-unavailable = Tryb pełnoekranowy jest niedostępny w tej przeglądarce lub ramce.\n\
role-admin = Administrator\n\
role-moderator = Moderator\n\
role-user = Użytkownik\n\
status-reader = Czytelnik\n\
status-pending = Oczekuje\n\
status-suspended = Zawieszone\n\
status-restricted = Ograniczone\n\
status-manager = Menedżer\n\
status-member = Członek\n\
landing-eyebrow = ExoNovel · Web, Desktop i Mobile\n\
landing-title-row1 = Wspólne pisanie kreatywne\n\
landing-title-row2 = W którym autorzy zachowują własność swoich dzieł\n\
landing-title-row3 = ... z natury!\n\
landing-lead = ExoNovel to platforma do wspólnego pisania kreatywnego i lokalno-pierwszego publikowania dla autorów, współtwórców i zespołów literackich. Twórz powieści, eseje, opowiadania, scenariusze i poezję razem, zachowując kryptograficzną własność manuskryptów.\n\
landing-cta = Zaloguj się do ExoNovel\n\
landing-cap-aria = Możliwości platformy\n\
landing-prev-slide = Poprzedni slajd\n\
landing-next-slide = Następny slajd\n\
slide-1-tab = Twoje teksty, Twoje prawa\n\
slide-1-title = Twórzcie razem, zachowując własność każdego swojego pomysłu\n\
slide-1-p1 = ExoNovel to przestrzeń do twórczego pisania, w której możesz tworzyć historie samodzielnie lub wspólnie ze znajomymi, współautorami i grupami pisarskimi w czasie rzeczywistym. Zamiast gubić informację o autorstwie w chaotycznych wspólnych dokumentach, każdy profil postaci, konspekt fabuły, oś czasu, motyw i scena pozostają wyraźnie i bezpiecznie przypisane do swojego twórcy — włącznie z komentarzami, które dodajesz przy pracach innych osób.\n\
slide-1-p2 = Współpraca nigdy więc nie oznacza utraty własnej pracy. Sam decydujesz, co pozostaje prywatne, co Twoja grupa może współedytować, a co inni pisarze mogą pożyczać i rozwijać we własnych historiach — z Twoją w pełni niezależną, zdecentralizowaną tożsamością przypisaną na stałe do tego, co stworzyłeś.\n\
slide-2-tab = Jeden twórca, wiele Person\n\
slide-2-title = Jedna tożsamość i tyle Person, ile tylko zechcesz\n\
slide-2-p1 = Pisanie powieści sci-fi ze znajomymi, publikowanie poezji pod pseudonimem i szkicowanie reportaży pod prawdziwym nazwiskiem nie powinno zmuszać Cię do żonglowania trzema osobnymi kontami. ExoNovel pozwala tworzyć wiele Person — każda ma własną nazwę wyświetlaną lub uchwyt, biogram i awatar, działa też jako proxy publikacji (możesz publikować jako wybrana Persona) oraz ma własny dostęp do społeczności czytelników i współpracowników, dzięki czemu możesz nawet rozmawiać jako Persona o swoich i cudzych tekstach. Twórcy ExoNovel nie muszą ujawniać światu swojej prawdziwej tożsamości, choć mogą to zrobić, jeśli chcą — wszystko pod jednym niezależnym logowaniem.\n\
slide-2-p2 = Przełączaj Persony jednym kliknięciem, aby od razu przejść do osobnej przestrzeni roboczej Persony z własnymi projektami, czatami grupowymi i gatunkami. Współtwórcy i czytelnicy widzą dokładnie tę nazwę Persony, którą wybrałeś dla danej przestrzeni, a wszystko, co napiszesz we wszystkich swoich Personach, pozostaje uporządkowane i trwale prawnie Twoje dzięki bezpiecznemu, zdecentralizowanemu identyfikatorowi P2P Twojej tożsamości.\n\
slide-3-tab = Pisz, gdziekolwiek jesteś\n\
slide-3-title = Online i offline — zsynchronizuj wszystkie swoje urządzenia\n\
slide-3-p1 = Twórz bezpośrednio w przeglądarce zawsze, gdy masz dostęp do sieci, lub kontynuuj pisanie bez internetu dzięki naszym darmowym aplikacjom na systemy Linux, macOS, Windows, Android i iOS. Nasze darmowe aplikacje pomagają synchronizować pracę z wersją przeglądarkową, a za niewielką opłatą miesięczną (lub jeszcze niższą w rozliczeniu rocznym) Twoje dzieła online i lokalne są zawsze pod ręką w jednym wirtualnym domu pisarskim.\n\
slide-3-p2 = Zacznij scenę w telefonie w drodze, dopracuj rozdział na laptopie później i ręcznie synchronizuj pracę na żądanie między urządzeniami offline a siecią, kiedy tylko chcesz — albo włącz automatyczną synchronizację, aby każdy szkic był aktualny na wszystkich ekranach.\n\
slide-4-tab = Łącz po swojemu\n\
slide-4-title = Podłącz swoje narzędzia i zachowaj pełną swobodę\n\
slide-4-p1 = Twoje pisanie nie powinno być uwięzione na jednej platformie. Loguj się tak, jak wolisz, pisz w formatach dopasowanych do Twojego projektu i łącz zewnętrzne dyski w chmurze, narzędzia oraz procesy robocze na potrzeby kopii zapasowych, szybkiego eksportu, publikacji, projektów wieloplatformowych lub czegokolwiek innego, czego wymaga Twój proces twórczy.\n\
slide-4-p2 = W ExoNovel wszystko współpracuje ze sobą bez zamykania Cię w jednym ekosystemie. Dodawaj połączenia zawsze, gdy pomagają, łącz narzędzia wraz z rozwojem projektów i odłączaj dowolną usługę w każdej chwili, zachowując pełny dostęp do swojego konta, Person i dzieł.\n\
landing-modes-title = W sieci, na Twoim urządzeniu i razem w synchronizacji\n\
landing-modes-sub = Pisz za darmo w przeglądarce i w naszych aplikacjach na urządzenia. Współpraca między pisarzami synchronizuje się automatycznie w sieci i na urządzeniach za darmo — a drobna opłata miesięczna lub roczna dotyczy wyłącznie automatycznej synchronizacji Twojej własnej półki między przeglądarką a urządzeniami.\n\
mode-free-badge = Zawsze za darmo\n\
mode-free-title = W przeglądarce i na urządzeniu\n\
mode-free-desc = Twórz, zapraszaj współautorów i pisz wspólnie w przeglądarce oraz w darmowych aplikacjach na Linuxa, macOS, Windows, Androida i iOS — z darmową automatyczną synchronizacją współpracy między pisarzami w sieci i na urządzeniach.\n\
mode-monthly-badge = Synchronizacja osobista\n\
mode-monthly-title = Synchronizacja osobista — $9 / mies.\n\
mode-monthly-desc = Utrzymuj własne szkice w przeglądarce i na urządzeniach offline w automatycznej synchronizacji end-to-end ($9/mies. lub równowartość w lokalnej walucie).\n\
mode-annual-badge = Roczna synchronizacja osobista\n\
mode-annual-title = Synchronizacja osobista — $90 / rok\n\
mode-annual-desc = Pełna automatyczna synchronizacja między Twoim profilem w sieci a własnymi urządzeniami ($7,50/mies. efektywnie w lokalnej walucie — dwa miesiące gratis względem planu miesięcznego).\n\
landing-formats-title = Wybierz format i zacznij tworzyć\n\
landing-formats-sub = Niezależnie od tego, czy piszesz pierwszą powieść, wypracowanie do szkoły czy scenariusz krótkiego filmu — zacznij w przejrzystym układzie stworzonym dla Twojego stylu pisania.\n\
format-novel-title = Powieści\n\
format-novel-desc = Twórz całe światy od zera. Porządkuj bohaterów, zwroty akcji i rozdziały w jednym miejscu, żeby wielkie pomysły nigdy się nie pogubiły.\n\
format-article-title = Artykuły i literatura faktu\n\
format-article-desc = Zamieniaj pomysły i materiały w mocne eseje, wpisy na bloga lub prace szkolne dzięki czytelnym konspektom i źródłom.\n\
format-short-title = Opowiadania\n\
format-short-desc = Dopracuj haczyk, zwrot akcji i finał — idealne do krótkich form, opowiadań i własnych zbiorów historii.\n\
format-screenplay-title = Scenariusze i skrypty\n\
format-screenplay-desc = Pisz sceny i dialogi wyglądające jak prawdziwe scenariusze filmowe lub wideo — formatowane automatycznie podczas pisania.\n\
format-poetry-title = Poezja\n\
format-poetry-desc = Dopasowuj rytm, strofy i podziały wersów, które zostają dokładnie tam, gdzie je ustawisz — od jednego wiersza po cały tomik.\n\
signin-back-home = ← Wstecz\n\
signin-title = Zaloguj się do ExoNovel\n\
signin-subtitle = Uwierzytelnij się, aby rozwiązać swoją autorytatywną tożsamość did:peer i otworzyć obszar roboczy.\n\
signin-checking-session = Sprawdzanie istniejącej sesji...\n\
signin-invite-badge = Osobiste zaproszenie\n\
signin-invited-group = zaprosił(a) Cię do grupy w ExoNovel:\n\
signin-invited-platform = zaprosił(a) Cię do dołączenia do ExoNovel.\n\
signin-create-heading = Utwórz konto\n\
signin-continue-heading = Kontynuuj do ExoNovel\n\
signin-or-email = lub przez e-mail\n\
signin-name-label = Imię i nazwisko\n\
signin-email-label = E-mail\n\
signin-password-label = Hasło\n\
signin-authenticating = Uwierzytelnianie...\n\
signin-create-btn = Utwórz konto\n\
signin-submit-btn = Zaloguj się\n\
signin-have-account = Masz już konto? Zaloguj się\n\
signin-need-account = Nie masz konta? Utwórz je\n\
signin-auth-failed = Uwierzytelnianie nie powiodło się.\n\
footer-brand-prefix = ExoNovel, od\n\
privacy-page-title = Polityka prywatności — ExoNovel\n\
privacy-effective = Data wejścia w życie i ostatnia aktualizacja: 24 listopada 2026\n\
privacy-heading = Polityka prywatności ExoNovel\n\
privacy-intro = ExoNovel (https://exonovel.exosystems.net) to platforma do wspólnego pisania kreatywnego i lokalno-pierwszego publikowania prowadzona przez Exosystems (https://exosystems.net). Niniejsza Polityka prywatności wyjaśnia, w jaki sposób zbieramy, wykorzystujemy, przechowujemy, chronimy i usuwamy dane osobowe oraz dane użytkownika Google.\n\
privacy-s1-title = 1. Zbierane informacje\n\
privacy-s1-intro = Zbieramy wyłącznie dane niezbędne do uwierzytelniania konta, działania obszaru roboczego i realizacji funkcji włączonych przez użytkownika:\n\
privacy-s1-google-label = Dane konta logowania Google (openid, email, profile): \n\
privacy-s1-google-body = Podczas logowania przez Google otrzymujemy zweryfikowany adres e-mail, status weryfikacji, nazwę wyświetlaną, imię i nazwisko, URL zdjęcia profilowego, język oraz identyfikator konta Google.\n\
privacy-s1-drive-label = Opcjonalne dane połączonego Dysku Google: \n\
privacy-s1-drive-body = Podstawowe logowanie nigdy nie żąda uprawnień Dysku Google. Dopiero po wyraźnym połączeniu Dysku Google w Preferencjach lub Dokumentacji ExoNovel uzyskuje dostęp do wyliczania folderów, tworzenia kopii zapasowych Markdown/ADR i przywracania lub usuwania plików wybranych w obszarze roboczym.\n\
privacy-s1-profile-label = Inne dane logowania i profilu autora: \n\
privacy-s1-profile-body = Przy logowaniu przez GitHub lub e-mail przechowujemy nazwę wyświetlaną, pseudonim, biogram, stronę WWW, lokalizację, preferowany format, preferencje języków interfejsu i pisania, strefę czasową, preferencje powiadomień, awatary (64px, 256px, 1024px) oraz klucz publiczny / did:peer.\n\
privacy-s1-works-label = Manuskrypty i zapisy współpracy: \n\
privacy-s1-works-body = Dzieła twórcze, biblie opowieści, persony, członkostwa w grupach współpracy, polecenia oraz zaproszenia utworzone lub udostępnione w ExoNovel.\n\
privacy-s1-sec-label = Bezpieczeństwo i diagnostyka techniczna: \n\
privacy-s1-sec-body = Znaczniki czasu logowania, adres IP, nagłówek User-Agent przeglądarki oraz logi błędów używane wyłącznie do ochrony kont i stabilności usługi.\n\
privacy-s2-title = 2. Pliki cookie i pamięć przeglądarki\n\
privacy-s2-body = ExoNovel używa wyłącznie niezbędnych plików cookie sesji uwierzytelniania (HttpOnly) oraz tymczasowej pamięci sesji przeglądarki do zachowania oczekujących kodów zaproszeń podczas przekierowań logowania. Nie stosujemy zewnętrznych plików cookie reklamowych ani śledzących.\n\
privacy-s3-title = 3. Sposób wykorzystania danych\n\
privacy-s3-li1 = Uwierzytelnianie sesji i rozwiązywanie tożsamości did:peer w przeglądarce, na komputerach i urządzeniach mobilnych.\n\
privacy-s3-li2 = Wyświetlanie wybranej persony, pseudonimu, awatara i preferencji językowych (w tym układu RTL).\n\
privacy-s3-li3 = Obsługa wspólnych grup literackich, atrybucji współautorów i zaproszeń inicjowanych przez użytkownika.\n\
privacy-s3-li4 = Wykonywanie inicjowanych przez użytkownika kopii zapasowych na połączonym Dysku Google.\n\
privacy-s3-li5 = Wysyłka włączonych przez użytkownika wiadomości e-mail transakcyjnych, bezpieczeństwa i powiadomień (z notes@exosystems.net, noreply@exosystems.net lub support@exosystems.net).\n\
privacy-s3-li6 = Zapobieganie nadużyciom, nieautoryzowanemu dostępowi i naruszeniom Regulaminu.\n\
privacy-s4-title = 4. Zasady danych użytkowników Google API (Limited Use) i zakaz AI NCII\n\
privacy-s4-intro = Wykorzystanie i przekazywanie informacji otrzymanych z interfejsów Google API jest w pełni zgodne z polityką Google API Services User Data Policy, w tym wymaganiami Limited Use.\n\
privacy-s4-li1-label = Brak reklam i sprzedaży danych: \n\
privacy-s4-li1-body = Nigdy nie sprzedajemy, nie wynajmujemy ani nie przekazujemy danych użytkowników Google ani Twoich tekstów brokerom danych ani platformom reklamowym.\n\
privacy-s4-li2-label = Brak trenowania ogólnych modeli AI: \n\
privacy-s4-li2-body = ExoNovel nie wykorzystuje danych użytkowników Google, plików Dysku Google ani prywatnych manuskryptów do trenowania ogólnych modeli AI lub ML.\n\
privacy-s4-li3-label = Brak generowania obrazów i zero tolerancji dla AI NCII: \n\
privacy-s4-li3-body = ExoNovel jest platformą tekstową. Nie generuje obrazów, wideo ani dźwięku i bezwzględnie zakazuje używania ExoNovel lub Google API do tworzenia lub dystrybucji AI NCII.\n\
privacy-s4-li4-label = Ograniczenia dostępu personelu: \n\
privacy-s4-li4-body = Personel Exosystems nie czyta prywatnych plików na Dysku Google ani manuskryptów, chyba że wyrazisz wyraźną zgodę na wsparcie techniczne, wymaga tego bezpieczeństwo lub prawo.\n\
privacy-s5-title = 5. Przechowywanie danych, bezpieczeństwo i ochrona kryptograficzna\n\
privacy-s5-body = Cały ruch do ExoNovel jest szyfrowany przez HTTPS/TLS. Dane webowe i stan konta przechowywane są w zarządzanych bazach danych PostgreSQL i zarządzanych usługach uwierzytelniania na infrastrukturze chmurowej klasy korporacyjnej wraz z dostarczaniem poczty transakcyjnej. Opcjonalne tokeny połączonych aplikacji zewnętrznych przechowywane po stronie serwera są szyfrowane kopertowo przez dedykowane zarządzanie kluczami i odizolowane od głównych danych logowania. W natywnych instalacjach wykorzystujących synchronizację peer-to-peer Willow i iroh dane są szyfrowane end-to-end na urządzeniu.\n\
privacy-s6-title = 6. Cofanie dostępu, eksport i usuwanie danych\n\
privacy-s6-li1-label = Odłącz i cofnij dostęp Google w dowolnym momencie: \n\
privacy-s6-li1-body = Możesz odłączyć Dysk Google w Preferencjach -> Połączone aplikacje (co natychmiast unieważnia tokeny przez https://oauth2.googleapis.com/revoke bez usuwania konta ExoNovel) lub w ustawieniach konta Google: https://myaccount.google.com/permissions.\n\
privacy-s6-li2-label = Wnioski o eksport i usunięcie konta: \n\
privacy-s6-li2-body = Możesz zażądać pełnego eksportu lub trwałego usunięcia konta, pisząc na support@exosystems.net lub exonomyapp@gmail.com. Zweryfikowane zgłoszenia realizujemy w ciągu 30 dni.\n\
privacy-s7-title = 7. Retencja danych, prywatność dzieci i aktualizacje\n\
privacy-s7-body = Przechowujemy dane tylko tak długo, jak konto jest aktywne lub wymagają tego przepisy. ExoNovel nie jest skierowany do dzieci poniżej 13 roku życia (lub 16 lat zgodnie z lokalnym prawem). O istotnych zmianach poinformujemy aktywnych użytkowników.\n\
privacy-s8-title = 8. Kontakt\n\
privacy-s8-body = W sprawach prywatności, danych Google lub usunięcia konta napisz na support@exosystems.net lub exonomyapp@gmail.com.\n\
terms-page-title = Warunki korzystania z usługi — ExoNovel\n\
terms-effective = Data wejścia w życie i ostatnia aktualizacja: 24 listopada 2026\n\
terms-heading = Warunki korzystania z usługi ExoNovel\n\
terms-intro = Korzystając z ExoNovel (https://exonovel.exosystems.net), prowadzonego przez Exosystems (https://exosystems.net), akceptujesz niniejsze Warunki korzystania z usługi oraz Politykę prywatności (/privacy).\n\
terms-s1-title = 1. Własność Twoich dzieł twórczych\n\
terms-s1-body = Zachowujesz pełną własność i prawa autorskie do wszystkich manuskryptów, opowieści, postaci, notatek, scenariuszy i wierszy publikowanych w ExoNovel. Udzielasz platformie wyłącznie ograniczonej licencji technicznej na przechowywanie, renderowanie i synchronizację zgodnie z Twoimi preferencjami.\n\
terms-s2-title = 2. Konta, klucze i dozwolone użytkowanie\n\
terms-s2-body = Odpowiadasz za bezpieczeństwo danych logowania i kluczy urządzenia did:peer. Musisz mieć ukończone 13 lat (lub wymagany wiek minimalny w Twojej jurysdykcji). Zabrania się naruszania bezpieczeństwa platformy i rozsyłania spamu.\n\
terms-s3-title = 3. Zabronione treści i zgodność z Google APIs ToS\n\
terms-s3-intro = ExoNovel jest platformą tekstową i nie oferuje narzędzi do generowania obrazów, wideo ani dźwięku. Egzekwujemy pełną zgodność z Google APIs Terms of Service i zero tolerancji dla szkodliwych treści:\n\
terms-s3-li1-label = Bezwzględny zakaz AI NCII: \n\
terms-s3-li1-body = Zabrania się używania ExoNovel lub połączonych interfejsów Google API do tworzenia, przechowywania lub rozpowszechniania niekonsensualnych treści intymnych generowanych przez AI (AI NCII) ani deepfake'ów.\n\
terms-s3-li2-label = Materiały nielegalne i naruszenia: \n\
terms-s3-li2-body = CSAM, treści bez zgody, nękanie, mowa nienawiści oraz naruszenia praw autorskich są surowo zabronione i skutkują natychmiastowym zablokowaniem konta.\n\
terms-s4-title = 4. Połączone aplikacje zewnętrzne\n\
terms-s4-body = Opcjonalne integracje, takie jak Dysk Google, uruchamiane są wyłącznie po wyraźnej zgodzie użytkownika i mogą zostać cofnięte w dowolnej chwili w Preferencjach -> Połączone aplikacje.\n\
terms-s5-title = 5. Dostępność usługi, plany synchronizacji i kontakt\n\
terms-s5-body = ExoNovel oferuje współpracę webową, lokalne przechowywanie na urządzeniu oraz opcjonalne plany synchronizacji osobistej. W sprawach prawnych i wsparcia napisz na support@exosystems.net lub exonomyapp@gmail.com.\n\
preferences-subtitle = Preferencje konta, języków, przeglądu synchronizacji i dostarczania powiadomień (zakupy, paywalle i plany znajdują się w Profilu).\n\
preferences-nav-aria = Sekcje preferencji\n\
sec-account = Konto i suwerenna tożsamość\n\
sec-connected-apps = Połączone aplikacje i Dokumenty Google\n\
sec-appearance-langs = Języki ({ $count })\n\
sec-sync-storage = Sieć, urządzenie i synchronizacja współpracy\n\
sec-notifications = Kanały powiadomień\n\
sec-admin-allowlist = Lista dostępu i konta\n\
account-title = Konto i suwerenna tożsamość\n\
save-account-btn = Zapisz preferencje konta\n\
upload-avatar-label = Prześlij zdjęcie profilowe (WebP 64px / 256px / 1024px)\n\
root-identity-label = Główna tożsamość (did:peer)\n\
display-name-label = Nazwa wyświetlana\n\
pen-name-field-label = Domyślny pseudonim\n\
website-label = Strona WWW\n\
location-label = Lokalizacja i strefa czasowa\n\
preferred-format-label = Preferowany format pisania\n\
timezone-label = Strefa czasowa\n\
author-bio-label = Biogram autora\n\
format-opt-novel = Powieści\n\
format-opt-article = Artykuły i literatura faktu\n\
format-opt-short = Opowiadania\n\
format-opt-screenplay = Scenariusze\n\
format-opt-poetry = Poezja\n\
appearance-title = Architektura dwóch języków ({ $count } języków)\n\
appearance-desc = Język aplikacji steruje menu, nawigacją i kierunkiem układu (automatyczne RTL dla arabskiego, hebrajskiego i perskiego). Język pisania steruje edytorami niezależnie i zapisuje się bezpośrednio na koncie.\n\
offline-packs-title = Zdecentralizowane pakiety językowe offline\n\
offline-packs-desc = Aplikacje ExoNovel na urządzeniach pobierają wybrane pakiety językowe bezpośrednio z publicznej przestrzeni nazw Willow tylko do odczytu:\n\
save-theme-lang-btn = Zapisz preferencje językowe\n\
sync-title = Pisanie w sieci, na urządzeniu i synchronizacja współpracy\n\
sync-sub = Korzystaj z ExoNovel za darmo w przeglądarce i za darmo offline na urządzeniach. Synchronizacja współpracy między pisarzami jest darmowa w obu środowiskach.\n\
sync-m1-title = W przeglądarce (Darmowe)\n\
sync-m1-desc = Obszar roboczy w chmurze dostępny z dowolnej przeglądarki z natychmiastową współpracą między autorami i grupami.\n\
sync-m2-title = Na urządzeniu (Darmowe)\n\
sync-m2-desc = Przechowywanie offline-first na Windows, macOS, Linux, Android i iOS — pisz wszędzie i zachowaj pełną lokalną kontrolę nad biblioteką.\n\
sync-m3-title = Synchronizacja własnych urządzeń ($9/mies. · $90/rok)\n\
sync-m3-desc = Szyfrowana end-to-end synchronizacja utrzymująca Twoje własne szkice offline w stałej zgodności z Twoim profilem w przeglądarce.\n\
sync-collab-title = Współpraca z innymi pisarzami jest darmowa wszędzie\n\
sync-collab-desc = Za każdym razem, gdy dodajesz współpracowników, synchronizacja między nimi działa automatycznie i za darmo — niezależnie od tego, czy jedna osoba pisze w przeglądarce, a druga w aplikacji na komputerze lub telefonie. Opłata dotyczy wyłącznie synchronizacji Twojej własnej biblioteki między urządzeniem a profilem w sieci.\n\
sync-zk-title = Kryptograficzna prywatność zero-knowledge\n\
sync-zk-desc = Szkice synchronizowane z urządzeń oraz wspólne pakiety danych są szyfrowane end-to-end przez nadawcę przed przejściem przez infrastrukturę przekaźnika ExoNovel.\n\
sync-manage-in-profile = Zobacz plany synchronizacji w Profilu →\n\
notif-channels-title = Wieloplatformowe kanały dostarczania\n\
notif-email-prefix = Transakcyjna usługa e-mail (notes@exosystems.net)\n\
notif-email-active = · Dostarczanie e-mail aktywne\n\
notif-email-unset = · Poświadczenia poczty transakcyjnej nie są skonfigurowane\n\
notif-send-test = Wyślij powiadomienie testowe i e-mail\n\
notif-in-app-title = Strumień na żywo i dzwonek w aplikacji\n\
notif-in-app-desc = Natychmiastowe dostarczanie przez stały strumień czasu rzeczywistego.\n\
notif-web-push-title = Powiadomienia przeglądarki WWW\n\
notif-web-push-desc = Natywne banery systemowe przez Notification API przeglądarki.\n\
notif-native-push-title = Natywne powiadomienia urządzeń (Android UnifiedPush + FCM, iOS/macOS APNs, Windows WNS, Linux)\n\
notif-email-title = Transakcyjny e-mail (Notatki z ExoNovel)\n\
notif-digest-label = Częstotliwość podsumowań e-mail\n\
notif-digest-instant = Natychmiastowy e-mail\n\
notif-digest-daily = Dzienny raport\n\
notif-digest-off = E-mail wyłączony\n\
notif-security-title = Alerty bezpieczeństwa i logowania\n\
notif-security-desc = Powiadomienie, gdy suwerenna tożsamość uwierzytelni się na nowym urządzeniu.\n\
notif-maturity-title = Alerty wydań skanera dojrzałości\n\
notif-maturity-desc = Powiadomienie, gdy śledzone zależności opublikują nową wersję.\n\
notif-save-btn = Zapisz preferencje kanałów\n\
devices-title = Zarejestrowane punkty końcowe Push (AOTA)\n\
devices-sub = Zarejestruj dowolny natywny lub webowy transport powiadomień: UnifiedPush (Android/Linux), FCM (Android), APNs (iOS/macOS) lub WNS (Windows).\n\
device-platform-label = Platforma\n\
device-transport-label = Transport powiadomień\n\
device-label-field = Etykieta urządzenia\n\
device-token-label = Adres URL punktu końcowego lub token urządzenia\n\
device-token-ph = https://push.example.org/... lub token FCM/APNs\n\
device-register-btn = Zarejestruj punkt końcowy Push\n\
device-th-label = Etykieta\n\
device-th-platform = Platforma\n\
device-th-transport = Transport\n\
device-th-last-seen = Ostatnio widziane\n\
device-plat-android = Android\n\
device-plat-ios = iOS\n\
device-plat-linux = Linux\n\
device-plat-macos = macOS\n\
device-plat-windows = Windows\n\
device-plat-web = Przeglądarka WWW\n\
device-tr-unifiedpush = UnifiedPush (Otwarty standard)\n\
device-tr-fcm = FCM (Firebase Cloud Messaging)\n\
device-tr-apns = APNs (Apple Push Notification service)\n\
device-tr-wns = WNS (Windows Push Notification Services)\n\
device-tr-webpush = Web Push (VAPID)\n\
admin-allowlist-title = Lista dostępu do dokumentacji\n\
admin-allowlist-sub = Określa, kto może przeglądać MADR 4.0.0 CMS ExoNovel i na jakim poziomie. Kliknij dowolny did:peer poniżej, aby wypełnić pole.\n\
admin-grant-ph = did:peer:4z... lub e-mail\n\
admin-note-ph = Notatka\n\
admin-save-access-btn = Zapisz dostęp\n\
admin-th-user = Użytkownik\n\
admin-th-email = E-mail\n\
admin-th-status = Status\n\
admin-th-actions = Akcje\n\
admin-remove-btn = Usuń\n\
admin-owner-badge = Właściciel\n\
admin-accounts-title = Zarejestrowane konta i role\n\
admin-th-role = Rola\n\
admin-th-did-populate = did:peer (kliknij, aby wstawić)\n\
admin-th-provider = Dostawca\n\
admin-display-name-ph = Nazwa wyświetlana\n\
admin-pen-name-ph = Pseudonim\n\
admin-save-account-btn = Zapisz zmiany konta\n\
preferences-msg-avatar-size = Plik awatara musi mieć maksymalnie 2 MB.\n\
preferences-msg-avatar-processing = Przetwarzanie wariantów awatara...\n\
preferences-msg-avatar-saved = Awatar zapisany.\n\
preferences-msg-saved = Preferencje zapisane.\n\
preferences-toast-saved = Zapisano preferencje\n\
preferences-toast-notif-saved = Zaktualizowano kanały powiadomień\n\
preferences-toast-device-reg = Zarejestrowano urządzenie Push\n\
preferences-toast-test-sent = Wysłano powiadomienie testowe i e-mail\n\
preferences-msg-allowlist-updated = Zaktualizowano listę dostępu.\n\
preferences-toast-tier-updated = Zaktualizowano poziom dostępu\n\
preferences-toast-entry-removed = Usunięto wpis z listy dostępu\n\
preferences-msg-account-updated = Zaktualizowano konto.\n\
preferences-toast-perm = Uprawnienia powiadomień przeglądarki:\n\
connected-apps-title = Połączone aplikacje i Dokumenty Google\n\
connected-apps-desc = Podstawowe logowanie używa wyłącznie zakresu tożsamości (openid, email, profile). Połącz Dysk i Dokumenty Google tutaj, aby tworzyć, przeglądać i tworzyć kopie zapasowe manuskryptów i ADR.\n\
google-drive-docs-title = Dysk Google i Dokumenty Google\n\
connect-google-btn = Połącz Dysk i Dokumenty Google\n\
reconnect-google-btn = Połącz ponownie Google\n\
disconnect-revoke-btn = Odłącz i cofnij dostęp\n\
status-connected = Połączono\n\
status-not-connected = Niepołączono\n\
status-revoked = Cofnięto\n\
conn-primary-signin-title = Podstawowe metody logowania (tylko tożsamość)\n\
conn-loading-accounts = Ładowanie połączonych kont...\n\
conn-session-auth = Uwierzytelniono poświadczeniami sesji.\n\
conn-signin-linked = Logowanie połączone\n\
conn-scopes-prefix = Zakresy:\n\
conn-auth-acct-fallback = Autoryzowane konto Google\n\
conn-drive-optional-desc = Opcjonalna autoryzacja per plik (drive.file) do tworzenia Dokumentów Google, zapisu kopii .md i przeglądania ExoNovel Docs.\n\
conn-revoke-confirm-msg = Cofnąć tokeny OAuth ExoNovel dla Dysku i Dokumentów Google? Odłączy to kopie zapasowe Drive bez wpływu na główne logowanie do ExoNovel.\n\
conn-revoke-confirm-btn = Potwierdź cofnięcie\n\
conn-redirect-configured = Adres przekierowania OAuth (skonfigurowany u dostawcy)\n\
conn-redirect-missing = Wymagane poświadczenia Google OAuth po stronie serwera\n\
conn-copy-uri-btn = Kopiuj URI\n\
conn-toast-uri-copied = Skopiowano Redirect URI\n\
drive-ws-title = Obszar roboczy Dokumentów i Dysku Google\n\
drive-ws-sub = Twórz edytowalne Dokumenty Google z Markdown, przeglądaj foldery ExoNovel, podglądaj pliki i zarządzaj Koszem.\n\
drive-new-doc-btn = + Nowy Dokument Google\n\
drive-new-folder-btn = + Nowy folder\n\
drive-viewing-trash = Przeglądanie Kosza\n\
drive-trash-btn = Kosz\n\
drive-refresh-files = Odśwież pliki\n\
drive-ready-suffix = jest gotowy w Dokumentach Google.\n\
drive-open-gdocs = Otwórz w Dokumentach Google ↗\n\
drive-new-folder-ph = Nazwa nowego folderu...\n\
drive-create-folder-btn = Utwórz folder\n\
drive-doc-title-label = Tytuł dokumentu\n\
drive-doc-title-ph = Rozdział 1 — Konspekt\n\
drive-target-fmt-label = Format docelowy\n\
drive-fmt-gdoc = Dokument Google (natywny edytowalny)\n\
drive-fmt-md = Markdown (.md)\n\
drive-md-content-label = Treść Markdown\n\
drive-md-content-ph = # Tytuł — Wpisz scenę lub notatki w Markdown...\n\
drive-save-btn = Zapisz w Dokumentach / Dysku Google\n\
drive-my-drive-root = Mój dysk\n\
drive-search-ph = Szukaj plików na Dysku...\n\
drive-search-btn = Szukaj\n\
drive-loading-files = Ładowanie plików z Dysku Google...\n\
drive-th-name = Nazwa\n\
drive-th-type = Typ\n\
drive-th-modified = Zmodyfikowano\n\
drive-th-actions = Akcje\n\
drive-mime-folder = Folder\n\
drive-mime-gdoc = Dokument Google\n\
drive-mime-gsheet = Arkusz Google\n\
drive-mime-gslides = Prezentacje Google\n\
drive-mime-md = Markdown (.md)\n\
drive-mime-txt = Tekst\n\
drive-mime-file = Plik\n\
drive-save-inline = Zapisz\n\
drive-open-doc-btn = Otwórz Doc ↗\n\
drive-open-btn = Otwórz ↗\n\
drive-preview-btn = Podgląd\n\
drive-rename-btn = Zmień nazwę\n\
drive-restore-btn = Przywróć\n\
drive-delete-forever-btn = Usuń trwale\n\
drive-trash-item-btn = Do kosza\n\
drive-confirm-perm-delete = Potwierdzić trwałe usunięcie?\n\
drive-empty-files = Brak plików w tym widoku. Kliknij '+ Nowy Dokument Google' lub zapisz ADR z sekcji Admin Services.\n\
drive-close-preview = Zamknij podgląd\n\
drive-toast-doc-copied = Skopiowano treść dokumentu\n\
conn-msg-list-err = Nie udało się pobrać listy plików Dysku i Dokumentów Google.\n\
conn-msg-load-err = Nie udało się załadować połączonych aplikacji.\n\
conn-msg-revoking = Odłączanie i cofanie tokenów Google...\n\
conn-msg-revoked = Odłączono Dysk i Dokumenty Google oraz cofnięto tokeny OAuth.\n\
conn-toast-revoked = Cofnięto dostęp do Dysku i Dokumentów Google\n\
conn-msg-revoke-err = Nie udało się cofnąć autoryzacji Google.\n\
conn-msg-creating-folder = Tworzenie folderu...\n\
conn-toast-folder-created = Utworzono folder na Dysku Google\n\
conn-msg-folder-err = Tworzenie folderu nie powiodło się.\n\
conn-msg-doc-required = Podaj zarówno tytuł, jak i treść Markdown.\n\
conn-msg-converting-gdoc = Konwertowanie Markdown do natywnego Dokumentu Google...\n\
conn-msg-uploading-md = Wysyłanie pliku Markdown na Dysk Google...\n\
conn-toast-doc-saved = Zapisano dokument w Dokumentach / Dysku Google\n\
conn-msg-preview-err = Podgląd nie powiódł się.\n\
conn-toast-item-updated = Zaktualizowano element na Dysku\n\
conn-msg-action-err = Operacja nie powiodła się.\n\
tab-overview = Przegląd\n\
tab-works = Dzieła\n\
tab-groups = Grupy i zaproszenia\n\
tab-wallet = Portfel\n\
tab-paywalls = Paywalle\n\
tab-plans = Plany\n\
tab-personas = Persony\n\
tab-langs-alerts = Języki i powiadomienia\n\
profile-tabs-aria = Sekcje profilu\n\
profile-overview-title = Przegląd tożsamości twórcy\n\
profile-overview-desc = Twoja suwerenna tożsamość spaja dzieła, persony, grupy, wypłaty oraz zakupy czytelników.\n\
active-persona-label = Aktywna persona\n\
profile-sync-plan-label = Plan synchronizacji osobistej:\n\
personas-label = Persony\n\
groups-label = Grupy\n\
referrals-label = Polecenia\n\
profile-referred-by = Polecono przez:\n\
profile-personas-unit = kluczy obszaru roboczego\n\
profile-groups-unit = grup współpracy\n\
profile-referrals-unit = dołączonych pisarzy\n\
works-title = Utworzone i rozwidlone dzieła\n\
works-desc = Każdy manuskrypt przechowuje wspólne edycje Loro CRDT oraz ścieżki uprawnień Willow Meadowcap powiązane z aktywną personą.\n\
works-novels-title = Powieści i serie\n\
works-novels-desc = Rozdziały i sceny zapisywane z darmowymi lub płatnymi progami dostępu konfigurowanymi w zakładce Paywalle.\n\
works-scripts-title = Scenariusze i poezja\n\
works-scripts-desc = Wielojęzyczny edytor tekstu ({ $count } języków + RTL) z kursorami współpracy na żywo.\n\
groups-title = Grupy i menedżerowie\n\
groups-composer-label = Edytor grupy\n\
groups-name-label = Nazwa grupy\n\
groups-name-ph = np. Redaktorzy Antologii\n\
groups-desc-label = Opis\n\
groups-desc-ph = Nad czym współpracuje ta grupa\n\
groups-create-btn = Utwórz grupę\n\
groups-invite-btn = Zaproś do grupy\n\
groups-set-member-btn = Ustaw jako członka\n\
groups-assign-mgr-btn = Przypisz menedżera\n\
invites-title = Zaproszenia i polecenia\n\
invites-sub = Zaproś pisarzy i śledź polecone rejestracje.\n\
invites-create-btn = Utwórz link zaproszenia\n\
invites-th-scope = Zakres zaproszenia\n\
invites-th-link = Link zaproszenia\n\
invites-th-uses = Użycia\n\
invites-th-created = Utworzono\n\
invites-scope-general = Ogólne zaproszenie ExoNovel\n\
wallet-tab-title = Połączone portfele i metody płatności\n\
wallet-tab-sub = Wybierz sposób odbierania płatności od czytelników i opłacania planów synchronizacji osobistej w lokalnych walutach, kartami oraz kryptowalutami.\n\
wallet-selected-rail-title = Aktywna ścieżka rozliczeń\n\
wallet-selected-rail-desc = Używana przy aktywacji planów synchronizacji osobistej oraz wypłatach dla autorów.\n\
wallet-card-desc = Karty, Apple Pay, Google Pay oraz lokalne bramki walutowe.\n\
wallet-solana-desc = Natychmiastowe wypłaty w stablecoinach i odblokowania czytelników.\n\
wallet-btc-desc = Tanie faktury Lightning dla globalnych mikroodblokowań i subskrypcji.\n\
ledger-wallet-title = Transakcje portfela i paragony\n\
ledger-wallet-sub = Pełny rejestr przychodów autora, paragonów czytelników i opłat za plan synchronizacji.\n\
paywalls-title = Paywalle autorów i dostęp czytelników\n\
paywalls-sub = Zdecyduj, które historie, rozdziały i elementy świata pozostają darmowe dla wszystkich, a które odblokowują się za opłatą — z automatycznym podziałem przychodów dla współautorów.\n\
paywalls-free-tier-title = Darmowe rozdziały publiczne\n\
paywalls-free-tier-desc = Udostępniaj pierwsze rozdziały lub całe książki bezpłatnie, aby nowi czytelnicy mogli poznać Twoją twórczość.\n\
paywalls-unlock-title = Paywalle dla opowieści i rozdziałów\n\
paywalls-unlock-desc = Ustalaj ceny odblokowania w preferowanej walucie dla kart, płatności mobilnych i portfeli krypto.\n\
paywalls-splits-title = Podział przychodów współautorów\n\
paywalls-splits-desc = Gdy piszecie wspólnie w grupie, przychody z paywalli trafiają przejrzyście do każdego przypisanego twórcy.\n\
paywalls-ledger-title = Odblokowania czytelników i aktywność paywalli\n\
paywalls-ledger-sub = Dzieła odblokowane przez Ciebie jako czytelnika oraz płatne odblokowania w Twoich historiach.\n\
paywalls-empty = Brak jeszcze zarejestrowanych sprzedaży paywalli ani odblokowań czytelników.\n\
plans-title = Dostęp do pisania i plany synchronizacji własnych urządzeń\n\
plans-sub = Pisanie w przeglądarce jest darmowe, pisanie na własnych urządzeniach jest darmowe, a synchronizacja współpracy między pisarzami jest zawsze darmowa — nawet gdy jedna osoba jest w sieci, a druga offline na urządzeniu. Płatny plan służy wyłącznie do synchronizacji Twoich własnych szkiców między urządzeniem a profilem w sieci.\n\
plans-payment-rail-note = Wybrana metoda płatności\n\
plans-change-wallet-btn = Konfiguruj w Portfelu →\n\
plans-free-title = Sieć, urządzenie i współpraca (Darmowe)\n\
plans-free-desc = Darmowe pisanie w przeglądarce, darmowe pisanie lokalne na urządzeniach oraz darmowa synchronizacja współpracy z zespołem.\n\
wallet-peer-prefix = Docelowy węzeł usługi ExoNovel:\n\
wallet-currency-label = Lokalna waluta\n\
wallet-rail-label = Domyślna metoda płatności (AOTA)\n\
wallet-cur-usd = USD (9 $/mies. · 90 $/rok)\n\
wallet-cur-eur = EUR (9 €/mies. · 90 €/rok)\n\
wallet-cur-gbp = GBP (7 £/mies. · 70 £/rok)\n\
wallet-cur-pln = PLN (36 zł/mies. · 360 zł/rok)\n\
wallet-cur-ngn = NGN (13 500 ₦/mies. · 135 000 ₦/rok)\n\
wallet-cur-kes = KES (1200 KSh/mies. · 12 000 KSh/rok)\n\
wallet-cur-inr = INR (750 ₹/mies. · 7500 ₹/rok)\n\
wallet-cur-brl = BRL (45 R$/mies. · 450 R$/rok)\n\
wallet-rail-card = Karta / lokalna bramka walutowa\n\
wallet-rail-solana = Solana Pay / USDC\n\
wallet-rail-btc = Bitcoin Lightning (L402)\n\
wallet-rail-eth = Base / Arbitrum / Ethereum\n\
wallet-rail-mobile = Płatność mobilna / PIX / UPI\n\
wallet-free-current = Obecny plan (Darmowy)\n\
wallet-free-switch = Przełącz na darmowy\n\
wallet-mo-title = Synchronizacja osobista miesięczna (ekw. 9 $/mies.)\n\
wallet-mo-desc = Szyfrowana synchronizacja łącząca Twoje własne szkice offline z Twoim profilem w przeglądarce.\n\
wallet-mo-active = Aktywny plan miesięczny\n\
wallet-mo-activate = Aktywuj 9 $/miesiąc\n\
wallet-yr-title = Synchronizacja osobista roczna (ekw. 90 $/rok)\n\
wallet-yr-desc = 2 miesiące gratis · pełna szyfrowana synchronizacja między Twoimi urządzeniami a profilem w sieci.\n\
wallet-yr-active = Aktywny plan roczny\n\
wallet-yr-activate = Aktywuj 90 $/rok\n\
ledger-th-type = Typ\n\
ledger-th-amount = Kwota\n\
ledger-th-cycle = Cykl\n\
ledger-th-details = Szczegóły\n\
ledger-th-date = Data\n\
personas-title = Pseudonimy i persony\n\
personas-sub = Każda persona posiada własny klucz podprzestrzeni kryptograficznej oraz awatar, łącząc się z Twoją główną tożsamością.\n\
persona-default-writer = Pisarz\n\
persona-use-btn = Użyj\n\
persona-edit-btn = Edytuj personę i awatar\n\
persona-display-ph = Nazwa wyświetlana\n\
persona-handle-ph = Uchwyt (@pseudonim)\n\
persona-bio-ph = Biogram\n\
persona-save-btn = Zapisz personę\n\
persona-create-heading = Utwórz nową personę\n\
persona-composer-label = Edytor persony\n\
persona-display-label = Nazwa wyświetlana persony\n\
persona-handle-label = Uchwyt\n\
persona-bio-label = Biogram\n\
persona-create-btn = Utwórz personę\n\
langs-quick-title = Osobiste języki szybkiego przełączania\n\
langs-quick-sub = Wybierz, które z { $count } obsługiwanych języków pojawią się w kompaktowym przełączniku paska górnego i edytorze pisania. Wszystkie { $count } pozostają dostępne w Preferencjach.\n\
langs-pinned-ui-label = Przypięte języki interfejsu\n\
langs-pinned-input-label = Przypięte języki wprowadzania tekstu\n\
langs-save-btn = Zapisz listy szybkiego przełączania\n\
activity-notif-title = Powiadomienia o aktywności, współpracy i sprzedaży\n\
activity-notif-sub = Wybierz, które zdarzenia persony, zaproszenia do grup, przychody z paywalli i zakupy czytelników mają wysyłać powiadomienia.\n\
notif-earn-title = Przychody autora z paywalli\n\
notif-earn-desc = Powiadomienie, gdy czytelnik odblokuje Twoje płatne dzieła.\n\
notif-purch-title = Zakupy czytelników i paragony\n\
notif-purch-desc = Potwierdzenia zakupu dzieł lub odblokowania paywalli innych autorów.\n\
notif-inv-title = Zaproszenia do grup i zmiany ról\n\
notif-inv-desc = Zaproszenia i przypisania roli Menedżera.\n\
notif-ref-title = Rejestracje z poleceń\n\
notif-ref-desc = Alerty, gdy pisarz dołączy przez Twój osobisty link zaproszenia.\n\
notif-collab-title = Uwagi współautorów i współpracowników\n\
notif-collab-desc = Komentarze i odpowiedzi w udostępnionych dziełach.\n\
notif-fork-title = Wzmianki i odgałęzienia (forki)\n\
notif-fork-desc = Alerty, gdy Twoje elementy fabuły zostaną rozwidlone z zachowaniem autorstwa.\n\
activity-notif-save-btn = Zapisz reguły powiadomień o aktywności\n\
profile-toast-persona-created = Utworzono personę\n\
profile-toast-persona-updated = Zaktualizowano personę\n\
profile-msg-img-size = Obraz może mieć maksymalnie 2 MB.\n\
profile-toast-avatar-done = Przetworzono awatar persony\n\
profile-toast-group-created = Utworzono grupę\n\
profile-toast-role-updated = Zaktualizowano rolę członka\n\
profile-toast-invite-copied = Skopiowano link zaproszenia\n\
profile-toast-plan-updated = Zaktualizowano plan synchronizacji\n\
profile-toast-langs-saved = Zapisano szybkie przełączniki języków\n\
profile-toast-notif-saved = Zapisano preferencje powiadomień o aktywności\n\
cms-all = Wszystkie\n\
cms-on-hold = Wstrzymane\n\
cms-ready = Gotowe\n\
cms-accepted = Zaakceptowane\n\
cms-proposed = Proponowane\n\
cms-search-placeholder = Szukaj ADR...\n\
cms-sidebar-title = MADR 4.0.0 CMS\n\
cms-records-count-suffix = rekordów\n\
cms-hide = Ukryj\n\
cms-show-explorer = Pokaż eksplorator\n\
cms-read-adr = Czytaj ADR\n\
cms-new-madr = + Nowy MADR 4.0\n\
cms-tooling-proposals = Tooling & Releases\n\
cms-inference-runtimes = Środowiska wnioskowania AI\n\
cms-owner-tasks = Zadania właściciela i operacje\n\
cms-connect-google-docs = Połącz Dokumenty Google\n\
cms-backup-drive = Kopia zapasowa na Dysk\n\
cms-backup-title = Utwórz kopię zapasową wszystkich dokumentów ExoNovel na Dysku Google\n\
cms-backup-dest-default = Miejsce docelowe: ExoNovel Docs/\n\
cms-backup-dest-prefix = Miejsce docelowe: ExoNovel Docs/ na\n\
cms-backup-fmt-gdoc = Dokumenty Google (edytowalne)\n\
cms-backup-fmt-md = Markdown (.md)\n\
cms-backup-start = Rozpocznij kopię zapasową\n\
cms-drive-synced-suffix = jest zsynchronizowany na Dysku Google.\n\
cms-open-drive-btn = Otwórz w Dokumentach / Dysku Google ↗\n\
cms-select-adr-prompt = Wybierz rekord z eksploratora po lewej stronie.\n\
cms-words-suffix = słów\n\
cms-min-read-suffix = min czytania\n\
cms-trans-canonical = Kanoniczny (EN)\n\
cms-trans-translated = Przetłumaczono\n\
cms-trans-fallback-en = Wersja angielska (brak tłumaczenia)\n\
cms-save-gdoc-btn = Zapisz w Dokumentach Google\n\
cms-save-md-btn = Zapisz .md na Dysku\n\
cms-edit-adr-btn = Edytuj w MADR CMS\n\
cms-deps-title = Zależności narzędziowe i blokery\n\
cms-deps-empty = Brak blokujących zależności narzędziowych przypisanych do tego ADR.\n\
cms-deps-installed = zainstalowano\n\
cms-deps-latest = najnowsza\n\
cms-deps-req = wymagana\n\
cms-deps-constraint-ph = >=0.4.0\n\
cms-deps-cap-ph = Blokująca funkcja...\n\
cms-deps-satisfied = Spełnione\n\
cms-deps-link-btn = Powiąż zależność\n\
cms-editor-title-edit = Edytuj rekord MADR 4.0.0\n\
cms-editor-title-new = Utwórz nowy rekord MADR 4.0.0\n\
cms-editor-context-label = Edytor MADR\n\
cms-field-title = Tytuł\n\
cms-field-rel-path = Ścieżka względna (np. docs/adr/010-short.md)\n\
cms-field-status = Status\n\
cms-field-makers = Decydenci\n\
cms-field-context = Kontekst i opis problemu\n\
cms-field-drivers = Czynniki decyzyjne\n\
cms-field-outcome = Wynik decyzji\n\
cms-field-raw-md = Pełny Markdown (opcjonalne nadpisanie)\n\
cms-save-adr-btn = Zapisz ADR\n\
cms-status-opt-proposed = proposed\n\
cms-status-opt-on-hold = on-hold (oczekuje na narzędzia)\n\
cms-status-opt-ready = ready-to-build\n\
cms-status-opt-accepted = accepted\n\
cms-status-opt-deprecated = deprecated\n\
cms-status-opt-superseded = superseded\n\
cms-status-opt-rejected = rejected\n\
cms-on-this-page = Na tej stronie\n\
cms-tooling-catalog-title = Katalog narzędzi i skaner wydań\n\
cms-tooling-catalog-sub = Deterministyczny monitoring wersji crates.io powiązany z rekordami decyzji architektonicznych.\n\
cms-run-scan = Uruchom skan crates.io\n\
cms-th-tool = Narzędzie\n\
cms-th-installed = Zainstalowano\n\
cms-th-latest = Najnowsza\n\
cms-th-purpose = Przeznaczenie\n\
cms-add-tool-heading = Śledź kolejną zależność / narzędzie\n\
cms-add-tool-key-ph = Klucz (np. reqwest)\n\
cms-add-tool-name-ph = Nazwa wyświetlana\n\
cms-add-tool-pkg-ph = Pakiet crates.io\n\
cms-add-tool-ver-ph = Zainstalowana wersja\n\
cms-add-tool-purpose-ph = Dlaczego ExoNovel od tego zależy\n\
cms-add-tool-btn = Dodaj narzędzie\n\
cms-ai-providers-title = Dostawcy wnioskowania AI i aktywne modele\n\
cms-ai-providers-sub = Skonfigurowane lokalne środowisko wykonawcze CLI oraz zweryfikowane aktywne modele w tym środowisku.\n\
cms-refresh-models = Odśwież aktywne modele\n\
cms-ai-empty = Brak aktywnych dostawców wnioskowania skonfigurowanych w tym środowisku.\n\
cms-model-deprecated = Wycofany\n\
cms-model-cooldown = Wstrzymany\n\
cms-model-active = Aktywny\n\
cms-maturity-proposals-title = Propozycje dojrzałości\n\
cms-maturity-proposals-sub = Generuj rekomendacje aktualizacji dla śledzonych zależności oraz akceptuj lub odrzucaj propozycje.\n\
cms-generate-proposal = Generuj notatkę propozycji\n\
cms-proposals-empty = Brak notatek propozycji w wybranym filtrze. Wybierz narzędzie powyżej i wygeneruj propozycję.\n\
cms-proposal-filter-all = Wszystkie\n\
cms-proposal-filter-open = Otwarte\n\
cms-proposal-filter-accepted = Zaakceptowane\n\
cms-proposal-filter-dismissed = Odrzucone\n\
cms-proposal-status-prefix = Status:\n\
cms-proposal-accept = Zaakceptuj propozycję\n\
cms-proposal-dismiss = Odrzuć\n\
cms-proposal-reopen = Otwórz ponownie\n\
cms-proposal-rationale = Diagnostyka / Uzasadnienie:\n\
cms-owner-tasks-title = Zewnętrzna lista zadań właściciela i operacji\n\
cms-owner-tasks-sub = Zadania wymagające dostępu do zewnętrznych konsol lub konfiguracji serwera produkcyjnego. Zaznacz po wykonaniu, aby zapisać stan ukończenia w bazie danych.\n\
cms-task-done = Gotowe\n\
cms-task-pending = Oczekuje\n\
cms-msg-redirecting-google = Przekierowywanie do ekranu zgody Google...\n\
cms-msg-saving-gdoc = Zapisywanie aktywnego ADR do Dokumentów Google...\n\
cms-msg-saving-md = Tworzenie kopii aktywnego ADR jako .md na Dysku Google...\n\
cms-msg-save-failed = Zapis nie powiódł się.\n\
cms-toast-saved-drive = Zapisano w Dokumentach / Dysku Google\n\
cms-msg-backing-up-archive = Tworzenie kopii pełnego archiwum ExoNovel Docs i ADR na Dysku Google (to może chwilę potrwać)...\n\
cms-msg-archive-failed = Kopia archiwum nie powiodła się.\n\
cms-toast-archive-backed-up = Zapisano kopię archiwum na Dysku Google\n\
cms-toast-task-done = Zadanie oznaczone jako ukończone\n\
cms-toast-task-reopened = Zadanie otwarte ponownie\n\
cms-toast-task-failed = Nie udało się zaktualizować zadania\n\
cms-msg-saving-adr = Zapisywanie rekordu MADR 4.0.0...\n\
cms-msg-missing-token = Brak tokenu sesji.\n\
cms-toast-adr-saved = Zapisano ADR w CMS\n\
cms-toast-dep-linked = Powiązano zależność narzędzia z ADR\n\
cms-msg-scanning-crates = Wykonywanie deterministycznego skanu wydań crates.io...\n\
cms-toast-scan-done = Zaktualizowano katalog wydań crates.io\n\
cms-msg-scan-failed = Skanowanie nie powiodło się.\n\
cms-msg-refreshing-models = Odświeżanie aktywnych modeli w skonfigurowanych środowiskach wnioskowania...\n\
cms-toast-models-refreshed = Odświeżono aktywne modele dostawców\n\
cms-msg-generating-proposal = Uruchamianie analizy propozycji aktywnego wnioskowania...\n\
cms-toast-proposal-generated = Wygenerowano notatkę propozycji dojrzałości\n\
cms-toast-proposal-updated = Zaktualizowano status propozycji\n\
cms-toast-tool-added = Dodano narzędzie do katalogu dojrzałości\n\
cms-toast-copied = Skopiowano tekst do schowka\n\
nav-group-account = Konto\n\
nav-group-workspace = Przestrzeń robocza i powiadomienia\n\
nav-group-admin = Administracja\n\
nav-group-writing = Pisanie i współpraca\n\
nav-group-commerce = Rozliczenia i dostęp czytelników\n\
nav-group-personalization = Personalizacja\n\
split-resize-aria = Zmień szerokość paska nawigacji\n\
groups-context-collab = Kontekst współpracy\n\
groups-context-readers = Kontekst czytelników\n\
groups-context-custom = Grupa własna\n\
groups-builtin-badge = Wbudowana\n\
groups-auto-readers-hint = Zaproszenie do współpracy automatycznie dodaje także do grupy Czytelnicy.\n\
groups-also-include-label = Dołącz także w zaproszeniu:\n\
groups-invite-readers-btn = Zaproś do Czytelników\n\
notif-accept-btn = Akceptuj\n\
notif-accepted-badge = Zaakceptowano\n\
scratchpad-title-ph = Roboczy tytuł lub pomysł...\n\
scratchpad-body-ph = Zacznij pisać tutaj na żywo ze swoimi współpracownikami...\n\
scratchpad-collab-chip = Członkowie\n\
scratchpad-invite-note-ph = Dodaj krótką notatkę do zaproszenia...\n\
scratchpad-send-invite-btn = Zaproś\n\
scratchpad-invite-btn = Zaproś\n\
scratchpad-invite-sent-toast = Wysłano zaproszenie do notatnika\n\
scratchpad-readers-chk = Czytelnicy\n\
scratchpad-collab-chk = Współpracownicy\n\
scratchpad-collabs-toggle-aria = Przełącz panel członków\n\
scratchpad-owner-title = Właściciel / Menedżer\n\
scratchpad-invited-title = Zaproszony\n\
scratchpad-sync-active-aria = Synchronizacja na żywo\n\
scratchpad-sync-idle-aria = Loro zsynchronizowane\n\
notif-invite-email-pref-title = Zaproszenia dla współpracowników i czytelników\n\
notif-invite-email-pref-desc = Generuj powiadomienia i wiadomości e-mail podczas zapraszania uczestników.\n\
scratchpad-cancel-btn = Anuluj\n\
scratchpad-no-candidates = Brak innych dostępnych pisarzy do zaproszenia.\n\
scratchpad-status-invited = zaproszony\n\
scratchpad-status-active = aktywny\n\
scratchpad-status-owner = właściciel\n\
scratchpad-in-collabs-badge = W grupie Współpracownicy\n\
scratchpad-create-work-btn = Utwórz utwór\n\
scratchpad-work-created-badge = Utwór\n\
scratchpad-synced-label = Loro zsynchronizowane\n\
scratchpad-syncing-label = Synchronizowanie Loro...\n\
scratchpad-editing-suffix = pisze teraz\n\
scratchpad-switcher-label = Aktywny notatnik\n\
works-shared-empty = Nie utworzono jeszcze żadnych wspólnych utworów.\n\
works-collab-count-suffix = współtwórców\n\
guides-header-sub = Przewodniki krok po kroku dla uczniów i studentów piszących wspólnie w ExoNovel.\n\
guides-group-start = Pierwsze kroki\n\
guides-group-chapters = Rozdziały\n\
nav-collapse-sidebar = Zwiń pasek nawigacji\n\
nav-expand-sidebar = Pokaż pasek nawigacji\n\
status-away = Zaraz wracam\n\
status-working = Pracuję\n\
status-writing = Piszę\n\
status-offline = Offline\n\
presence-section-title = Statusy obecności\n\
presence-show-profile = Pokaż mój status na profilu\n\
presence-current-label = Bieżący status\n\
presence-manage-label = Własna lista statusów\n\
presence-add-ph = Dodaj status (np. Burza mózgów)...\n\
presence-add-btn = Dodaj status\n\
presence-toast-saved = Status zaktualizowany\n\
profile-email-label = E-mail konta\n\
profile-email-edit = Edytuj e-mail\n\
profile-email-save = Zapisz e-mail\n\
profile-email-ph = ty@przyklad.pl\n\
profile-email-toast-saved = E-mail zaktualizowany\n\
profile-email-unset = Brak adresu e-mail\n\
profile-referred-as = jako\n\
profile-copy-did-aria = Kopiuj did:peer\n\
device-acct-switch-title = Przełącz konto na tym urządzeniu\n\
device-acct-active = Zalogowano\n\
device-acct-forget = Usuń zapamiętane konto z tego urządzenia\n\
device-acct-switched = Przełączono konto\n\
device-acct-forgotten = Usunięto zapamiętane konto\n\
device-acct-pending-did = Oczekujący klucz\n\
scratchpad-create-btn = Utwórz\n\
scratchpad-members-chip = Członkowie\n\
scratchpad-in-members-badge = W członkach\n\
persona-current-badge = Bieżąca\n\
profile-email-save-failed = Nie udało się zaktualizować adresu e-mail.\n\
scratchpad-invite-trigger = Zaproś...\n\
scratchpad-readers-label = Czytelnicy\n\
device-acct-add = Dodaj konto\n\
device-acct-switch-failed = Nie udało się przełączyć konta\n\
scratchpad-create-menu-aria = Wybierz format utworu do utworzenia\n\
persona-menu-aria = Aktywna persona pisarska\n\
persona-active-label = Aktywna persona\n\
persona-manage-btn = Zarządzaj personami...\n\
profile-email-sso-locked = Zarządzane przez dostawcę logowania\n\
live-disconnected-aria = Strumień na żywo rozłączony — ponowne łączenie\n\
live-idle-aria = Połączono ze strumieniem na żywo (bezczynny)\n\
live-arriving-aria = Napływają aktualizacje społeczności na żywo\n\
scratchpad-occupancy-aria = Aktywni współpracownicy w tym dokumencie\n\
scratchpad-editing-title = edytuje tytuł\n\
scratchpad-editing-body = edytuje treść\n\
scratchpad-joined-notice = dołączył(a) do notatnika\n\
scratchpad-left-notice = opuścił(a) notatnik\n\
scratchpad-tenant-conflict = Konto zmieniło się podczas synchronizacji; odśwież lub przełącz z powrotem, aby spróbować ponownie.\n\
scratchpad-joined-toast = Dołączono do wspólnego dokumentu\n\
scratchpad-invite-unavailable = Nie udało się otworzyć zaproszenia do dokumentu.\n\
profile-overview-invites-banner = Oczekujące powiadomienia dla współpracowników i czytelników\n\
profile-overview-invites-btn = Przejdź do Grup i zaproszeń\n\
profile-incoming-title = Przychodzące powiadomienia dla współpracowników i czytelników\n\
profile-incoming-sub = Zaakceptuj zaproszenia, aby pisać wspólnie na żywo w dokumencie lub śledzić go jako Czytelnik.\n\
profile-incoming-empty = Brak oczekujących powiadomień dla współpracowników ani czytelników.\n\
profile-incoming-accept-btn = Zaakceptuj i otwórz\n\
profile-incoming-role-collaborator = Współautor\n\
profile-incoming-role-reader = Czytelnik\n\
scratchpad-reading-prefix = Czytanie\n\
scratchpad-writing-with-prefix = Pisanie z\n\
scratchpad-readonly-badge = Tylko do odczytu\n",
        "de" => "\
nav-sign-in = Anmelden\n\
nav-toggle-menu = Navigationsmenü umschalten\n\
nav-privacy = Datenschutzerklärung\n\
nav-terms = Nutzungsbedingungen\n\
live-connection-title = Globale Echtzeit-Stream-Verbindung\n\
ui-lang-aria = Ausgabesprache der App\n\
input-lang-aria = Eingabesprache beim Schreiben\n\
notifications-aria = Benachrichtigungen\n\
switch-persona = Persona wechseln\n\
create-personas-prompt = Erstelle Personas in deinem Profil\n\
default-persona-label = Standard-Persona\n\
active-badge = Aktiv\n\
mark-all-read = Alle als gelesen markieren\n\
mark-read = Als gelesen markieren\n\
no-notifications = Noch keine Benachrichtigungen.\n\
refresh-label = Aktualisieren\n\
cancel-label = Abbrechen\n\
dismiss-label = Schließen\n\
save-changes-short = Speichern\n\
confirm-label = Bestätigen\n\
copy-text-label = Text kopieren\n\
pen-name-label = Künstlername:\n\
pending-did-label = Ausstehende did:peer\n\
workspace-desc = Dein Schreibtisch hält alles, woran du gerade arbeitest, griffbereit — ob du deine erste Geschichte für die Schule gliederst, mit Freunden Figuren entwickelst oder allein Gedichte schreibst. Jede Figur, Zeitleiste, Szene und Notiz bleibt mit deinem Künstlernamen verknüpft, damit du Ideen frei teilen, gemeinsam lernen und deine Werke immer als deine eigenen behalten kannst.\n\
btn-profile-billing = Profil, Personas & Abrechnung\n\
btn-connected-apps = Verbundene Apps & Google Docs\n\
btn-open-cms = MADR Docs CMS öffnen\n\
workspace-key-label = Aktiver Persona-Schlüssel (did:peer)\n\
choose-image-btn = Profilbild wählen\n\
persona-choose-avatar-btn = Persona-Bild wählen\n\
desk-start-eyebrow = Neues Projekt starten\n\
desk-start-title = Was möchtest du heute schreiben?\n\
desk-starter-novel-hint = Bereit auf deinem Regal: Handlungsübersicht · Figurenkarten · Kapitel-1-Entwurf · Welt-Zeitleiste.\n\
desk-starter-article-hint = Bereit auf deinem Regal: Einstiegsthese · Abschnittsgliederung · Quellennotizen · Aufsatz-Entwurf.\n\
desk-starter-short-hint = Bereit auf deinem Regal: Einstiegshaken · Wendepunkt · Figuren-Moment · Szenenentwurf.\n\
desk-starter-script-hint = Bereit auf deinem Regal: Szenenkopf · Besetzung & Stimmen · Beat Sheet · Drehbuchseiten.\n\
desk-starter-poetry-hint = Bereit auf deinem Regal: Strophenentwurf · Rhythmusnotizen · Band-Reihenfolge · Widmung.\n\
desk-blocks-eyebrow = Geschichten-Bausteine\n\
desk-blocks-title = Dein Regal voller Bausteine\n\
desk-block-chars-title = Figuren\n\
desk-block-chars-desc = Behalte Heldinnen, Gegenspieler und Vorgeschichten im Blick — oder hole eine Figur von Freunden mit klarer Urhebernennung in deine Szene.\n\
desk-block-plots-title = Handlungen\n\
desk-block-plots-desc = Skizziere Wendepunkte, Kapitel und Überraschungen, damit deine Geschichte rund vom Anfang bis zum Schluss fließt.\n\
desk-block-timelines-title = Zeitleisten\n\
desk-block-timelines-desc = Ordne, was zuerst, danach oder vor Jahren geschah — ideal für Krimis, Trilogien oder gemeinsame Schulprojekte.\n\
desk-block-themes-title = Themen & Motive\n\
desk-block-themes-desc = Halte die großen Fragen, Stimmungen und Leitmotive fest, damit alle Co-Autorinnen auf derselben Wellenlänge bleiben.\n\
desk-scratchpad-eyebrow = Notizblock\n\
desk-scratchpad-label = Schneller Ideenblock\n\
desk-scratchpad-title = Halte eine schnelle Idee fest\n\
desk-note-title-label = Arbeitstitel oder Impuls\n\
desk-note-title-ph = z. B. Regen auf den Stufen der Bibliothek...\n\
desk-note-body-label = Erste Zeilen oder Szenenskizze\n\
desk-note-body-ph = Schreibe ein paar Sätze, teste einen Dialog oder wechsle oben deine Schreibsprache...\n\
desk-note-keep-btn = Idee auf dem Schreibtisch anheften\n\
desk-note-clear-btn = Leeren\n\
desk-note-pinned-msg = Idee für diese Sitzung auf deinem Schreibtisch angeheftet\n\
guides-eyebrow = Dear World · Benutzerhandbücher\n\
guides-sidebar-title = Erste Schritte\n\
guides-sidebar-sub = Schritt-für-Schritt-Anleitungen für Schülerinnen und Studierende, die gemeinsames Schreiben auf ExoNovel entdecken.\n\
guides-open-desk-btn = Zum Schreibtisch\n\
guides-signin-btn = Anmelden und loslegen\n\
guides-loading = Dear World Guide wird geöffnet...\n\
guides-empty = Wähle links ein Kapitel aus, um zu beginnen.\n\
toast-did-copied = did:peer-ID kopiert\n\
toast-switched-persona = Persona gewechselt\n\
oauth-connected-google = Google Drive & Google Docs erfolgreich verbunden.\n\
theme-system-label = Systemdesign\n\
theme-light-label = Helles Design\n\
theme-dark-label = Dunkles Design\n\
fullscreen-enter-label = Vollbild\n\
fullscreen-exit-label = Vollbild beenden\n\
fullscreen-unavailable = Vollbild ist in diesem Browser oder Frame nicht verfügbar.\n\
role-admin = Admin\n\
role-moderator = Moderator\n\
role-user = Benutzer\n\
status-reader = Leser\n\
status-pending = Ausstehend\n\
status-suspended = Gesperrt\n\
status-restricted = Eingeschränkt\n\
status-manager = Manager\n\
status-member = Mitglied\n\
landing-eyebrow = ExoNovel · Web, Desktop & Mobil\n\
landing-title-row1 = Kollaboratives kreatives Schreiben\n\
landing-title-row2 = Bei dem Autorinnen und Autoren ihre Werke selbst besitzen\n\
landing-title-row3 = ... von Grund auf!\n\
landing-lead = ExoNovel ist eine Plattform für kollaboratives kreatives Schreiben und Local-First-Publizieren für Autorinnen, Co-Autoren und Literaturteams. Verfasse Romane, Essays, Kurzgeschichten, Drehbücher und Lyrik gemeinsam und behalte kryptografisches Eigentum an deinen Manuskripten.\n\
landing-cta = Bei ExoNovel anmelden\n\
landing-cap-aria = Plattformfunktionen\n\
landing-prev-slide = Vorherige Folie\n\
landing-next-slide = Nächste Folie\n\
slide-1-tab = Deine Texte, deine Rechte\n\
slide-1-title = Gemeinsam erschaffen und Eigentümer jeder eigenen Idee bleiben\n\
slide-1-p1 = ExoNovel ist ein kreativer Schreibraum, in dem du allein schreiben oder in Echtzeit mit Freundinnen, Co-Autoren und Schreibgruppen zusammenarbeiten kannst. Statt in unübersichtlichen geteilten Dokumenten den Überblick zu verlieren, wer was verfasst hat, bleiben jedes Figurenprofil, jeder Handlungsbogen, jede Zeitleiste, jedes Thema und jede Szene eindeutig und sicher der Person zugeordnet, die sie erschaffen hat — einschließlich deiner Kommentare zu den Werken anderer.\n\
slide-1-p2 = Zusammenarbeit kostet dich also niemals dein eigenes Werk. Du entscheidest, was privat bleibt, was deine Gruppe gemeinsam bearbeiten darf und was andere Schreibende mit deiner Erlaubnis in ihre eigenen Geschichten übernehmen und weiterspinnen können — mit deiner völlig unabhängigen, dezentralen Identität dauerhaft an deinem Werk.\n\
slide-2-tab = Ein Kopf, viele Personas\n\
slide-2-title = Eine Identität, so viele Personas, wie du möchtest\n\
slide-2-p1 = Eine Sci-Fi-Geschichte mit Freunden zu schreiben, Lyrik unter einem Pseudonym zu teilen und Sachtexte unter deinem echten Namen zu verfassen, sollte dich nicht zwingen, drei verschiedene Konten zu verwalten. ExoNovel unterstützt beliebig viele Personas — jede mit eigenem Anzeigenamen bzw. Handle, Bio und Avatar, zugleich als Publikations-Proxy (du kannst direkt als Persona veröffentlichen) sowie mit eigenem Zugang zu deiner Leser- und Mitwirkenden-Community, sodass du sogar als deine Persona über eigene und fremde Texte chatten kannst. Niemand auf ExoNovel muss seine wahre Identität öffentlich preisgeben, darf es aber jederzeit — alles unter einem einzigen, völlig unabhängigen Login.\n\
slide-2-p2 = Wechsle mit einem Klick sofort in einen anderen Persona-Arbeitsbereich mit eigenen Projekten, Gruppenchats und Genres. Mitwirkende und Lesende sehen genau den Persona-Anzeigenamen, den du für den jeweiligen Bereich gewählt hast, während alles, was du über alle Personas hinweg schreibst, dank der sicher dezentralen P2P-ID deiner Identität sauber organisiert und dauerhaft rechtmäßig dein Eigentum bleibt.\n\
slide-3-tab = Schreiben, wo du bist\n\
slide-3-title = Online und offline — alle Geräte im Einklang\n\
slide-3-p1 = Schreibe direkt im Browser, wann immer du online bist, oder arbeite ohne Internetverbindung weiter mit unseren kostenlosen Apps für Linux, macOS, Windows, Android und iOS. Unsere kostenlosen Apps halten dich mit deiner Web-Arbeit verbunden, und gegen eine kleine monatliche Gebühr (oder noch günstiger im Jahresabo) sind deine Online- und lokalen Werke jederzeit gemeinsam in deinem einen virtuellen Schreibzuhause griffbereit.\n\
slide-3-p2 = Beginne unterwegs auf dem Smartphone eine Szene, feile später am Laptop an einem Kapitel und synchronisiere deine Entwürfe bei Bedarf manuell zwischen Offline-Geräten und Web — oder aktiviere unsere automatische Synchronisation, damit jeder Entwurf auf allen Bildschirmen aktuell bleibt.\n\
slide-4-tab = Verbinde auf deine Art\n\
slide-4-title = Verknüpfe deine Tools, behalte volle Freiheit\n\
slide-4-p1 = Deine Texte sollten niemals in einer einzigen Plattform eingesperrt sein. Melde dich so an, wie es dir am besten passt, schreibe in den Formaten, die zu deinem Projekt gehören, und verknüpfe externe Cloud-Speicher, Schreibtools und Workflows für Backups, schnelle Exporte, Veröffentlichungen, plattformübergreifende Projekte oder was immer dein kreativer Prozess verlangt.\n\
slide-4-p2 = Alles in ExoNovel greift ineinander, ohne dich festzunageln. Füge Verbindungen hinzu, wann immer sie helfen, kombiniere Werkzeuge, wenn deine Projekte wachsen, und trenne jeden Dienst jederzeit wieder — bei vollem Zugriff auf dein Konto, deine Personas und deine Werke.\n\
landing-modes-title = Im Web, auf deinem Gerät und gemeinsam synchronisiert\n\
landing-modes-sub = Schreibe kostenlos im Webbrowser und in unseren nativen Geräte-Apps. Zusammenarbeit zwischen Schreibenden synchronisiert automatisch und kostenlos zwischen Web und Gerät — nur für die automatische Synchronisierung deiner eigenen persönlichen Entwürfe zwischen Web und Geräten fällt ein kleiner Monats- oder Jahresbetrag an.\n\
mode-free-badge = Dauerhaft kostenlos\n\
mode-free-title = Im Web & auf deinem Gerät\n\
mode-free-desc = Schreibe, lade Co-Autorinnen ein und arbeite zusammen im Browser sowie in unseren kostenlosen Linux-, macOS-, Windows-, Android- und iOS-Apps — inklusive kostenloser automatischer Team-Synchronisation zwischen Web und Geräten.\n\
mode-monthly-badge = Persönliche Sync\n\
mode-monthly-title = Persönliche Sync — 9 $ / Monat\n\
mode-monthly-desc = Halte deine eigenen Entwürfe im Web und auf deinen Offline-Geräten mit Ende-zu-Ende-Verschlüsselung automatisch synchron (9 $/Monat oder Gegenwert in Landeswährung).\n\
mode-annual-badge = Jährliche persönliche Sync\n\
mode-annual-title = Persönliche Sync — 90 $ / Jahr\n\
mode-annual-desc = Volle automatische Synchronisierung zwischen deinem eigenen Web-Profil und deinen persönlichen Geräten (effektiv 7,50 $/Monat in Landeswährung — zwei Monate gratis gegenüber dem Monatsplan).\n\
landing-formats-title = Format wählen und direkt losschreiben\n\
landing-formats-sub = Ob eigener Roman, Schulaufsatz oder Drehbuch für einen Kurzfilm — starte mit einem klaren Layout, das zu deiner Art zu schreiben passt.\n\
format-novel-title = Romane\n\
format-novel-desc = Baue ganze Welten von Grund auf. Behalte Figuren, Plot-Twists und Kapitel an einem Ort, damit große Ideen übersichtlich bleiben.\n\
format-article-title = Artikel & Sachbücher\n\
format-article-desc = Mach aus Ideen und Recherche starke Essays, Blogposts oder Schularbeiten mit klaren Gliederungen und sauberen Quellen.\n\
format-short-title = Kurzgeschichten\n\
format-short-desc = Triff den Einstieg, den Twist und das Ende auf den Punkt — ideal für Flash Fiction, einzelne Stories oder eigene Sammlungen.\n\
format-screenplay-title = Drehbücher & Skripte\n\
format-screenplay-desc = Schreibe Szenen und Dialoge wie in echten Film- oder Videoskripten — sauber formatiert, während du tippst.\n\
format-poetry-title = Lyrik\n\
format-poetry-desc = Gestalte Rhythmus, Strophen und Zeilenumbrüche genau so, wie du sie setzt — vom einzelnen Gedicht bis zum eigenen Band.\n\
signin-back-home = ← Zurück\n\
signin-title = Bei ExoNovel anmelden\n\
signin-subtitle = Authentifiziere dich, um deine maßgebliche did:peer-Identität aufzulösen und deinen Arbeitsbereich zu öffnen.\n\
signin-checking-session = Bestehende Sitzung wird geprüft...\n\
signin-invite-badge = Persönliche Einladung\n\
signin-invited-group = hat dich in diese Gruppe auf ExoNovel eingeladen:\n\
signin-invited-platform = hat dich zu ExoNovel eingeladen.\n\
signin-create-heading = Konto erstellen\n\
signin-continue-heading = Weiter zu ExoNovel\n\
signin-or-email = oder per E-Mail\n\
signin-name-label = Name\n\
signin-email-label = E-Mail\n\
signin-password-label = Passwort\n\
signin-authenticating = Authentifizierung läuft...\n\
signin-create-btn = Konto erstellen\n\
signin-submit-btn = Anmelden\n\
signin-have-account = Bereits ein Konto? Anmelden\n\
signin-need-account = Noch kein Konto? Konto erstellen\n\
signin-auth-failed = Authentifizierung fehlgeschlagen.\n\
footer-brand-prefix = ExoNovel, von\n\
privacy-page-title = Datenschutzerklärung — ExoNovel\n\
privacy-effective = Inkrafttreten & letzte Aktualisierung: 24. November 2026\n\
privacy-heading = ExoNovel Datenschutzerklärung\n\
privacy-intro = ExoNovel (https://exonovel.exosystems.net) ist eine Plattform für kollaboratives kreatives Schreiben und Local-First-Publizieren, betrieben von Exosystems (https://exosystems.net). Diese Erklärung beschreibt die Erhebung, Nutzung, Speicherung und Löschung personenbezogener Daten sowie von Google-Nutzerdaten.\n\
privacy-s1-title = 1. Welche Daten wir erheben\n\
privacy-s1-intro = Wir erheben nur die Daten, die für die Kontosicherheit, den kollaborativen Arbeitsbereich und ausdrücklich aktivierte Funktionen erforderlich sind:\n\
privacy-s1-google-label = Google-Anmeldedaten (openid, email, profile): \n\
privacy-s1-google-body = Bei der Anmeldung mit Google erhalten wir Ihre verifizierte E-Mail-Adresse, den Verifizierungsstatus, den Anzeigenamen, Vor- und Nachnamen, die Profilbild-URL, das Gebietsschema sowie die Google-Konto-ID.\n\
privacy-s1-drive-label = Optionale verbundene Google-Drive-Daten: \n\
privacy-s1-drive-body = Die primäre Anmeldung fordert niemals Google-Drive-Berechtigungen an. Erst wenn Sie Google Drive explizit in den Präferenzen oder der Dokumentation verbinden, darf ExoNovel Ordner auflisten, Markdown/ADR-Sicherungen hochladen sowie ausgewählte Dateien wiederherstellen oder in den Papierkorb verschieben.\n\
privacy-s1-profile-label = Weitere Anmelde- & Autorenprofilinformationen: \n\
privacy-s1-profile-body = Bei GitHub- oder E-Mail-Anmeldung speichern wir Anzeigenamen, Künstlernamen, Biografie, Website, Standort, bevorzugtes Format, UI- und Eingabesprachen, Zeitzone, Benachrichtigungsregeln, Avatare (64px, 256px, 1024px) sowie den öffentlichen Schlüssel / did:peer.\n\
privacy-s1-works-label = Manuskripte & Zusammenarbeitsdaten: \n\
privacy-s1-works-body = Kreative Werke, Story-Bibeln, Personas, Gruppenmitgliedschaften, Empfehlungen und Einladungen, die Sie erstellen oder teilen.\n\
privacy-s1-sec-label = Sicherheit & technische Diagnosedaten: \n\
privacy-s1-sec-body = Anmeldezeitpunkte, IP-Adresse, Browser-User-Agent und Fehlerprotokolle ausschließlich zum Schutz vor Missbrauch und für den zuverlässigen Betrieb.\n\
privacy-s2-title = 2. Cookies & Browser-Speicher\n\
privacy-s2-body = ExoNovel nutzt ausschließlich technisch notwendige HttpOnly-Authentifizierungs-Cookies sowie temporären Sitzungsspeicher des Browsers zur Erhaltung ausstehender Einladungscodes bei Anmelde-Weiterleitungen. Es werden keine Werbe- oder Tracking-Cookies verwendet.\n\
privacy-s3-title = 3. Wie wir Ihre Daten verwenden\n\
privacy-s3-li1 = Authentifizierung deiner Sitzung und Auflösung deiner did:peer-Identität im Web, auf dem Desktop und mobil.\n\
privacy-s3-li2 = Anzeige Ihrer gewählten Persona, des Künstlernamens, des Avatars und der Sprachpräferenzen (inkl. RTL).\n\
privacy-s3-li3 = Betrieb gemeinsamer Schreibgruppen, Autorenzuordnung und Einladungen.\n\
privacy-s3-li4 = Ausführung benutzergesteuerter Sicherungen und Exporte in Ihr verbundenes Google Drive.\n\
privacy-s3-li5 = Versand aktivierter Transaktions-, Sicherheits- und Benachrichtigungs-E-Mails (von notes@exosystems.net, noreply@exosystems.net oder support@exosystems.net).\n\
privacy-s3-li6 = Schutz vor Betrug, unbefugtem Zugriff und Verstößen gegen unsere Nutzungsbedingungen.\n\
privacy-s4-title = 4. Google API Services User Data Policy (Limited Use) & Verbot von AI NCII\n\
privacy-s4-intro = Die Verarbeitung und Weitergabe von Daten aus Google APIs erfolgt strikt gemäß der Google API Services User Data Policy einschließlich der Limited-Use-Anforderungen.\n\
privacy-s4-li1-label = Keine Werbung & kein Datenhandel: \n\
privacy-s4-li1-body = Wir verkaufen oder vermieten weder Google-Nutzerdaten noch Ihre Texte an Datenbroker oder Werbenetzwerke.\n\
privacy-s4-li2-label = Kein Training allgemeiner KI-Modelle: \n\
privacy-s4-li2-body = ExoNovel nutzt keine Google-Nutzerdaten, Drive-Dateien oder private Manuskripte zum Training allgemeiner KI- oder ML-Modelle.\n\
privacy-s4-li3-label = Keine Bildgenerierung & Nulltoleranz für AI NCII: \n\
privacy-s4-li3-body = ExoNovel ist eine textbasierte Plattform. Sie generiert weder Bilder noch Video oder Audio und untersagt strikt jede Nutzung für AI NCII.\n\
privacy-s4-li4-label = Eingeschränkter Mitarbeiterzugriff: \n\
privacy-s4-li4-body = Exosystems-Mitarbeitende lesen keine privaten Drive-Dateien oder Manuskripte, außer bei ausdrücklicher Support-Einwilligung, Sicherheitsvorfällen oder gesetzlicher Pflicht.\n\
privacy-s5-title = 5. Datenspeicherung, Sicherheit & Kryptografischer Schutz\n\
privacy-s5-body = Der gesamte Datenverkehr zu ExoNovel ist per HTTPS/TLS verschlüsselt. Gehostete Webdaten und Kontostatus werden in verwalteten PostgreSQL-Datenbanken und verwalteten Authentifizierungsdiensten auf einer Enterprise-Cloud-Infrastruktur gespeichert, ergänzt durch transaktionalen E-Mail-Versand. Optionale OAuth-Tokens verbundener externer Apps werden serverseitig durch dedizierte Schlüsselverwaltungs-Verschlüsselung geschützt und von den primären Anmeldedaten isoliert. Auf nativen Geräten mit Peer-to-Peer-Willow- und iroh-Relay-Synchronisierung werden Inhalte Ende-zu-Ende auf dem Gerät verschlüsselt.\n\
privacy-s6-title = 6. Widerruf, Export & Löschung Ihrer Daten\n\
privacy-s6-li1-label = Google-Zugriff jederzeit trennen & widerrufen: \n\
privacy-s6-li1-body = Sie können Google Drive unter Präferenzen -> Verbundene Apps trennen (sofortiger Token-Widerruf über https://oauth2.googleapis.com/revoke) oder jederzeit unter https://myaccount.google.com/permissions widerrufen.\n\
privacy-s6-li2-label = Export- & Löschanfragen: \n\
privacy-s6-li2-body = Fordern Sie einen Export oder die dauerhafte Löschung Ihres Kontos per E-Mail an support@exosystems.net oder exonomyapp@gmail.com an. Verifizierte Anträge werden innerhalb von 30 Tagen abgeschlossen.\n\
privacy-s7-title = 7. Aufbewahrung, Jugendschutz & Aktualisierungen\n\
privacy-s7-body = Wir speichern Kontodaten nur solange das Konto aktiv ist oder gesetzliche Pflichten bestehen. ExoNovel richtet sich nicht an Kinder unter 13 Jahren (bzw. 16 Jahren nach lokalem Recht). Wesentliche Änderungen werden hier veröffentlicht.\n\
privacy-s8-title = 8. Kontakt\n\
privacy-s8-body = Bei Fragen zum Datenschutz oder zu Google-Nutzerdaten wenden Sie sich an support@exosystems.net oder exonomyapp@gmail.com.\n\
terms-page-title = Nutzungsbedingungen — ExoNovel\n\
terms-effective = Inkrafttreten & letzte Aktualisierung: 24. November 2026\n\
terms-heading = ExoNovel Nutzungsbedingungen\n\
terms-intro = Mit dem Zugriff auf ExoNovel (https://exonovel.exosystems.net), betrieben von Exosystems (https://exosystems.net), akzeptieren Sie diese Nutzungsbedingungen und unsere Datenschutzerklärung (/privacy).\n\
terms-s1-title = 1. Eigentum an Ihren kreativen Werken\n\
terms-s1-body = Sie behalten das vollständige Eigentum und Urheberrecht an allen Manuskripten, Figuren, Notizen, Drehbüchern und Gedichten. Sie gewähren ExoNovel lediglich die technisch notwendige Lizenz zur Speicherung, Darstellung und Synchronisierung gemäß Ihren Präferenzen.\n\
terms-s2-title = 2. Konten, Schlüssel & zulässige Nutzung\n\
terms-s2-body = Sie sind für den Schutz Ihrer Zugangsdaten und did:peer-Schlüssel verantwortlich und müssen mindestens 13 Jahre alt sein. Eingriffe in die Plattformsicherheit, unbefugter Zugriff oder Spam sind untersagt.\n\
terms-s3-title = 3. Verbotene Inhalte & Google-APIs-Compliance\n\
terms-s3-intro = ExoNovel ist eine textbasierte Schreibplattform ohne Bild-, Video- oder Audio-Generierung. Wir setzen die Google APIs Terms of Service strikt durch:\n\
terms-s3-li1-label = Striktes Verbot von AI NCII: \n\
terms-s3-li1-body = Sie dürfen ExoNovel oder verbundene Google APIs nicht zur Erstellung, Speicherung oder Verbreitung von AI NCII oder Deepfakes nutzen.\n\
terms-s3-li2-label = Rechtswidrige & missbräuchliche Inhalte: \n\
terms-s3-li2-body = CSAM, nicht einvernehmliche intime Darstellungen, Belästigung, Hassrede und Urheberrechtsverletzungen führen zur sofortigen Kontokündigung.\n\
terms-s4-title = 4. Verbundene externe Apps\n\
terms-s4-body = Optionale Integrationen wie Google Drive werden nur nach Ihrer ausdrücklichen Zustimmung aktiviert und können jederzeit unter Präferenzen -> Verbundene Apps widerrufen werden.\n\
terms-s5-title = 5. Verfügbarkeit, Sync-Tarife & Kontakt\n\
terms-s5-body = ExoNovel bietet Web-Kollaboration, lokale Gerätespeicherung und optionale Tarife für die Synchronisierung persönlicher Geräte. Kontakt: support@exosystems.net oder exonomyapp@gmail.com.\n\
preferences-subtitle = Konto-, Sprach-, Sync-Übersichts- und Benachrichtigungspräferenzen (Käufe, Paywalls und Tarife bleiben im Profil).\n\
preferences-nav-aria = Präferenzen-Bereiche\n\
sec-account = Konto & Souveräne Identität\n\
sec-connected-apps = Verbundene Apps & Google Docs\n\
sec-appearance-langs = Sprachen ({ $count })\n\
sec-sync-storage = Web, Gerät & Team-Sync\n\
sec-notifications = Benachrichtigungskanäle\n\
sec-admin-allowlist = Docs-Zugriffsliste & Konten\n\
account-title = Konto & Souveräne Identität\n\
save-account-btn = Kontopräferenzen speichern\n\
upload-avatar-label = Profilbild hochladen (64px / 256px / 1024px WebP)\n\
root-identity-label = Stammidentität (did:peer)\n\
display-name-label = Anzeigename\n\
pen-name-field-label = Standard-Künstlername\n\
website-label = Website\n\
location-label = Ort & Zeitzone\n\
preferred-format-label = Bevorzugtes Schreibformat\n\
timezone-label = Zeitzone\n\
author-bio-label = Autorenbiografie\n\
format-opt-novel = Romane\n\
format-opt-article = Artikel & Sachbücher\n\
format-opt-short = Kurzgeschichten\n\
format-opt-screenplay = Drehbücher\n\
format-opt-poetry = Lyrik\n\
appearance-title = Zweisprachige Architektur ({ $count } Sprachen)\n\
appearance-desc = Die App-Sprache steuert Menüs, Navigation und Layout-Richtung (automatisches RTL für Arabisch, Hebräisch und Persisch). Die Schreibsprache steuert Editoren unabhängig und wird direkt im Konto gespeichert.\n\
offline-packs-title = Dezentrale Offline-Sprachpakete\n\
offline-packs-desc = ExoNovel-Geräteinstallationen laden jedes gewählte Sprachpaket direkt aus dem öffentlichen schreibgeschützten Willow-Namespace von ExoNovel:\n\
save-theme-lang-btn = Sprachpräferenzen speichern\n\
sync-title = Schreiben im Web, auf dem Gerät & Team-Sync\n\
sync-sub = Nutze ExoNovel kostenlos im Browser und kostenlos offline auf deinen Geräten. Die Zusammenarbeit zwischen Schreibenden synchronisiert in beiden Umgebungen kostenlos.\n\
sync-m1-title = Im Web (Kostenlos)\n\
sync-m1-desc = Cloud-Arbeitsbereich in jedem Browser mit Live-Zusammenarbeit zwischen Autorinnen und Gruppen.\n\
sync-m2-title = Auf deinem Gerät (Kostenlos)\n\
sync-m2-desc = Offline-First-Speicher auf Windows, macOS, Linux, Android und iOS — schreibe überall bei voller lokaler Kontrolle über deine Bibliothek.\n\
sync-m3-title = Eigene Geräte synchronisieren (9 $/Monat · 90 $/Jahr)\n\
sync-m3-desc = Ende-zu-Ende-verschlüsselte Synchronisierung, die deine eigenen Offline-Geräteentwürfe dauerhaft mit deinem eigenen Web-Profil abgleicht.\n\
sync-collab-title = Zusammenarbeit mit anderen Schreibenden ist überall kostenlos\n\
sync-collab-desc = Sobald du Mitwirkende hinzufügst, erfolgt die Synchronisation zwischen euch automatisch, um Texte zu teilen und gemeinsam zu bearbeiten — unabhängig davon, ob jemand im Browser oder auf dem Smartphone bzw. Laptop arbeitet. Nur das Synchronisieren deiner eigenen Geräteinhalte mit deinem eigenen Web-Profil ist kostenpflichtig.\n\
sync-zk-title = Zero-Knowledge Kryptografische Privatsphäre\n\
sync-zk-desc = Geräte-synchronisierte Entwürfe und geteilte Datenpakete werden vom Absender Ende-zu-Ende verschlüsselt, bevor sie die Relay-Infrastruktur von ExoNovel berühren.\n\
sync-manage-in-profile = Sync-Tarife im Profil ansehen →\n\
notif-channels-title = Plattformübergreifende Zustellungskanäle\n\
notif-email-prefix = Transaktionaler E-Mail-Dienst (notes@exosystems.net)\n\
notif-email-active = · E-Mail-Versand aktiv\n\
notif-email-unset = · Transaktionale E-Mail-Zugangsdaten nicht konfiguriert\n\
notif-send-test = Test-Benachrichtigung & E-Mail senden\n\
notif-in-app-title = In-App Live-Feed & Glocke\n\
notif-in-app-desc = Sofortige Zustellung über den persistenten Echtzeit-Stream.\n\
notif-web-push-title = Browser-Benachrichtigungen\n\
notif-web-push-desc = Native Systembanner über die Browser Notification API.\n\
notif-native-push-title = Native Push-Geräte (Android UnifiedPush + FCM, iOS/macOS APNs, Windows WNS, Linux)\n\
notif-email-title = Transaktionale E-Mail (Hinweise von ExoNovel)\n\
notif-digest-label = E-Mail-Zusammenfassungshäufigkeit\n\
notif-digest-instant = Sofortige E-Mail\n\
notif-digest-daily = Tägliche Zusammenfassung\n\
notif-digest-off = E-Mail deaktiviert\n\
notif-security-title = Sicherheits- & Anmeldewarnungen\n\
notif-security-desc = Hinweis, wenn sich deine souveräne Identität auf einem neuen Gerät anmeldet.\n\
notif-maturity-title = Reifegrad-Scanner Release-Warnungen\n\
notif-maturity-desc = Benachrichtigung, wenn überwachte Abhängigkeiten neue Versionen veröffentlichen.\n\
notif-save-btn = Kanal-Präferenzen speichern\n\
devices-title = Registrierte Push-Endpunkte (AOTA)\n\
devices-sub = Registriere beliebige Push-Transporte inklusive UnifiedPush (Android/Linux), FCM (Android), APNs (iOS/macOS) oder WNS (Windows).\n\
device-platform-label = Plattform\n\
device-transport-label = Push-Transport\n\
device-label-field = Gerätebezeichnung\n\
device-token-label = Endpunkt-URL oder Geräte-Token\n\
device-token-ph = https://push.example.org/... oder FCM/APNs-Token\n\
device-register-btn = Push-Endpunkt registrieren\n\
device-th-label = Bezeichnung\n\
device-th-platform = Plattform\n\
device-th-transport = Transport\n\
device-th-last-seen = Zuletzt gesehen\n\
device-plat-android = Android\n\
device-plat-ios = iOS\n\
device-plat-linux = Linux\n\
device-plat-macos = macOS\n\
device-plat-windows = Windows\n\
device-plat-web = Webbrowser\n\
device-tr-unifiedpush = UnifiedPush (Offener Standard)\n\
device-tr-fcm = FCM (Firebase Cloud Messaging)\n\
device-tr-apns = APNs (Apple Push Notification service)\n\
device-tr-wns = WNS (Windows Push Notification Services)\n\
device-tr-webpush = Web Push (VAPID)\n\
admin-allowlist-title = Dokumentations-Zugriffsliste\n\
admin-allowlist-sub = Steuert, wer ExoNovels MADR 4.0.0 CMS mit welcher Berechtigung einsehen darf. Klicke unten auf eine did:peer-ID zum Übernehmen.\n\
admin-grant-ph = did:peer:4z... oder E-Mail\n\
admin-note-ph = Notiz\n\
admin-save-access-btn = Zugriff speichern\n\
admin-th-user = Benutzer\n\
admin-th-email = E-Mail\n\
admin-th-status = Status\n\
admin-th-actions = Aktionen\n\
admin-remove-btn = Entfernen\n\
admin-owner-badge = Eigentümer\n\
admin-accounts-title = Registrierte Konten & Rollen\n\
admin-th-role = Rolle\n\
admin-th-did-populate = did:peer (zum Übernehmen klicken)\n\
admin-th-provider = Anbieter\n\
admin-display-name-ph = Anzeigename\n\
admin-pen-name-ph = Künstlername\n\
admin-save-account-btn = Kontoänderungen speichern\n\
preferences-msg-avatar-size = Avatar-Datei darf maximal 2 MB groß sein.\n\
preferences-msg-avatar-processing = Avatar-Varianten werden verarbeitet...\n\
preferences-msg-avatar-saved = Avatar gespeichert.\n\
preferences-msg-saved = Präferenzen gespeichert.\n\
preferences-toast-saved = Präferenzen gespeichert\n\
preferences-toast-notif-saved = Benachrichtigungskanäle aktualisiert\n\
preferences-toast-device-reg = Push-Gerät registriert\n\
preferences-toast-test-sent = Testbenachrichtigung & E-Mail gesendet\n\
preferences-msg-allowlist-updated = Zugriffsliste aktualisiert.\n\
preferences-toast-tier-updated = Zugriffsebene aktualisiert\n\
preferences-toast-entry-removed = Eintrag aus Zugriffsliste entfernt\n\
preferences-msg-account-updated = Konto aktualisiert.\n\
preferences-toast-perm = Browser-Benachrichtigungsberechtigung:\n\
connected-apps-title = Verbundene Apps & Google Docs\n\
connected-apps-desc = Die primäre Anmeldung nutzt nur Identitätsbereiche (openid, email, profile). Verbinde hier optional Google Drive & Google Docs zum Erstellen, Prüfen und Sichern deiner Markdown-Manuskripte und ADRs.\n\
google-drive-docs-title = Google Drive & Google Docs\n\
connect-google-btn = Google Drive & Docs verbinden\n\
reconnect-google-btn = Google neu verbinden\n\
disconnect-revoke-btn = Trennen & Widerrufen\n\
status-connected = Verbunden\n\
status-not-connected = Nicht verbunden\n\
status-revoked = Widerrufen\n\
conn-primary-signin-title = Primäre Anmeldemethoden (nur Identität)\n\
conn-loading-accounts = Verknüpfte Konten werden geladen...\n\
conn-session-auth = Mit Sitzungsdaten authentifiziert.\n\
conn-signin-linked = Anmeldung verknüpft\n\
conn-scopes-prefix = Bereiche:\n\
conn-auth-acct-fallback = Autorisiertes Google-Konto\n\
conn-drive-optional-desc = Optionale dateibezogene Autorisierung (drive.file) zum Erstellen von Google Docs, Speichern von .md-Backups und Durchsuchen von ExoNovel Docs.\n\
conn-revoke-confirm-msg = ExoNovels Google Drive & Docs OAuth-Tokens widerrufen? Dies trennt Drive-Sicherungen, ohne deine primäre ExoNovel-Anmeldung zu beeinträchtigen.\n\
conn-revoke-confirm-btn = Widerruf bestätigen\n\
conn-redirect-configured = OAuth-Weiterleitungs-URI (beim Anbieter konfiguriert)\n\
conn-redirect-missing = Serverseitige Google-OAuth-Zugangsdaten erforderlich\n\
conn-copy-uri-btn = URI kopieren\n\
conn-toast-uri-copied = Weiterleitungs-URI kopiert\n\
drive-ws-title = Google Docs & Drive Arbeitsbereich\n\
drive-ws-sub = Erstelle bearbeitbare Google Docs aus Markdown, durchsuche ExoNovel-Ordner, zeige Vorschauen an oder verwalte den Papierkorb.\n\
drive-new-doc-btn = + Neues Google Doc\n\
drive-new-folder-btn = + Neuer Ordner\n\
drive-viewing-trash = Papierkorb aktiv\n\
drive-trash-btn = Papierkorb\n\
drive-refresh-files = Dateien aktualisieren\n\
drive-ready-suffix = ist in Google Docs bereit.\n\
drive-open-gdocs = In Google Docs öffnen ↗\n\
drive-new-folder-ph = Name des neuen Ordners...\n\
drive-create-folder-btn = Ordner erstellen\n\
drive-doc-title-label = Dokumenttitel\n\
drive-doc-title-ph = Kapitel 1 — Gliederung\n\
drive-target-fmt-label = Zielformat\n\
drive-fmt-gdoc = Google Doc (nativ bearbeitbar)\n\
drive-fmt-md = Markdown (.md)\n\
drive-md-content-label = Markdown-Inhalt\n\
drive-md-content-ph = # Titel — Szene oder Notizen in Markdown schreiben...\n\
drive-save-btn = In Google Docs / Drive speichern\n\
drive-my-drive-root = Meine Ablage\n\
drive-search-ph = Drive-Dateien durchsuchen...\n\
drive-search-btn = Suchen\n\
drive-loading-files = Dateien aus Google Drive werden geladen...\n\
drive-th-name = Name\n\
drive-th-type = Typ\n\
drive-th-modified = Geändert\n\
drive-th-actions = Aktionen\n\
drive-mime-folder = Ordner\n\
drive-mime-gdoc = Google Doc\n\
drive-mime-gsheet = Google Tabelle\n\
drive-mime-gslides = Google Präsentation\n\
drive-mime-md = Markdown (.md)\n\
drive-mime-txt = Text\n\
drive-mime-file = Datei\n\
drive-save-inline = Speichern\n\
drive-open-doc-btn = Doc öffnen ↗\n\
drive-open-btn = Öffnen ↗\n\
drive-preview-btn = Vorschau\n\
drive-rename-btn = Umbenennen\n\
drive-restore-btn = Wiederherstellen\n\
drive-delete-forever-btn = Endgültig löschen\n\
drive-trash-item-btn = In Papierkorb\n\
drive-confirm-perm-delete = Endgültig löschen bestätigen?\n\
drive-empty-files = Keine Dateien in dieser Ansicht. Klicke '+ Neues Google Doc' oder sichere ADRs aus Admin Services.\n\
drive-close-preview = Vorschau schließen\n\
drive-toast-doc-copied = Dokumentinhalt kopiert\n\
conn-msg-list-err = Google Drive & Docs Dateien konnten nicht aufgelistet werden.\n\
conn-msg-load-err = Verbundene Apps konnten nicht geladen werden.\n\
conn-msg-revoking = Google-Tokens werden getrennt und widerrufen...\n\
conn-msg-revoked = Google Drive & Docs getrennt und OAuth-Tokens widerrufen.\n\
conn-toast-revoked = Google Drive & Docs widerrufen\n\
conn-msg-revoke-err = Google-Autorisierung konnte nicht widerrufen werden.\n\
conn-msg-creating-folder = Ordner wird erstellt...\n\
conn-toast-folder-created = Ordner in Google Drive erstellt\n\
conn-msg-folder-err = Ordnererstellung fehlgeschlagen.\n\
conn-msg-doc-required = Bitte sowohl Titel als auch Markdown-Inhalt eingeben.\n\
conn-msg-converting-gdoc = Markdown wird in natives Google Doc umgewandelt...\n\
conn-msg-uploading-md = Markdown-Datei wird zu Google Drive hochgeladen...\n\
conn-toast-doc-saved = Dokument in Google Docs / Drive gespeichert\n\
conn-msg-preview-err = Vorschau fehlgeschlagen.\n\
conn-toast-item-updated = Drive-Eintrag aktualisiert\n\
conn-msg-action-err = Aktion fehlgeschlagen.\n\
tab-overview = Übersicht\n\
tab-works = Werke\n\
tab-groups = Gruppen & Einladungen\n\
tab-wallet = Wallet\n\
tab-paywalls = Paywalls\n\
tab-plans = Tarife\n\
tab-personas = Personas\n\
tab-langs-alerts = Sprachen & Benachrichtigungen\n\
profile-tabs-aria = Profilbereiche\n\
profile-overview-title = Öffentliche Autorenübersicht\n\
profile-overview-desc = Deine souveräne Stammidentität verankert Werke, Personas, Gruppeneinladungen, Paywalls und Leserkäufe.\n\
active-persona-label = Aktive Persona\n\
profile-sync-plan-label = Persönlicher Sync-Tarif:\n\
personas-label = Personas\n\
groups-label = Gruppen\n\
referrals-label = Empfehlungen\n\
profile-referred-by = Eingeladen zu ExoNovel von:\n\
profile-personas-unit = Arbeitsbereichsschlüssel\n\
profile-groups-unit = Kollaborationsgruppen\n\
profile-referrals-unit = beigetretene Autoren\n\
works-title = Verfasste & geforkte Werke\n\
works-desc = Jedes Manuskript speichert kollaborative Loro-CRDT-Änderungen neben Willow-Meadowcap-Pfaden deiner aktiven Persona.\n\
works-novels-title = Romane & Fortsetzungen\n\
works-novels-desc = Kapitel und Szenen mit kostenlosen oder kostenpflichtigen Leserzugängen unter Paywalls konfiguriert.\n\
works-scripts-title = Drehbücher & Lyrik\n\
works-scripts-desc = Mehrsprachiger Texteditor ({ $count } Sprachen + RTL) mit Live-Kollaborationscursorn.\n\
groups-title = Gruppen & Manager\n\
groups-composer-label = Gruppeneditor\n\
groups-name-label = Gruppenname\n\
groups-name-ph = z. B. Anthologie-Redaktion\n\
groups-desc-label = Beschreibung\n\
groups-desc-ph = Woran diese Gruppe gemeinsam arbeitet\n\
groups-create-btn = Gruppe erstellen\n\
groups-invite-btn = In Gruppe einladen\n\
groups-set-member-btn = Als Mitglied setzen\n\
groups-assign-mgr-btn = Zum Manager ernennen\n\
invites-title = Einladungen & Empfehlungen\n\
invites-sub = Autorinnen einladen und beigetretene Empfehlungen verfolgen.\n\
invites-create-btn = Einladungslink erstellen\n\
invites-th-scope = Einladungsbereich\n\
invites-th-link = Einladungslink\n\
invites-th-uses = Nutzungen\n\
invites-th-created = Erstellt\n\
invites-scope-general = Allgemeine ExoNovel-Einladung\n\
wallet-tab-title = Verbundene Wallets & Zahlungswege\n\
wallet-tab-sub = Wähle, wie du Leserzahlungen empfängst und persönliche Geräte-Sync-Tarife über unterstützte Lokalwährungs-, Karten- und Krypto-Wege bezahlst.\n\
wallet-selected-rail-title = Aktiver Abwicklungsweg\n\
wallet-selected-rail-desc = Wird bei der Aktivierung persönlicher Sync-Tarife und für Autoren-Auszahlungen genutzt.\n\
wallet-card-desc = Karten, Apple Pay, Google Pay und lokale Währungsabwicklungen.\n\
wallet-solana-desc = Sekundenschnelle Stablecoin-Auszahlungen und direkte Leser-Freischaltungen.\n\
wallet-btc-desc = Günstige Lightning-Rechnungen für globale Mikro-Freischaltungen und Abos.\n\
ledger-wallet-title = Wallet-Transaktionen & Belege\n\
ledger-wallet-sub = Vollständiges Protokoll aus Autoreneinnahmen, Leser-Quittungen und Sync-Tarifgebühren.\n\
paywalls-title = Autoren-Paywalls & Leserzugang\n\
paywalls-sub = Lege fest, welche Geschichten, Kapitel oder Weltbau-Elemente für alle kostenlos bleiben und welche gegen Zahlung freigeschaltet werden — mit automatischer Aufteilung an Mitwirkende.\n\
paywalls-free-tier-title = Kostenlose öffentliche Kapitel\n\
paywalls-free-tier-desc = Halte Eröffnungskapitel oder ganze Bücher offen, damit neue Lesende dein Werk entdecken können.\n\
paywalls-unlock-title = Paywalls pro Geschichte & Kapitel\n\
paywalls-unlock-desc = Setze direkte Freischaltpreise in deiner bevorzugten Währung für Karten, Mobile Money und Krypto-Wallets.\n\
paywalls-splits-title = Automatische Anteile für Mitwirkende\n\
paywalls-splits-desc = Wenn ihr in einer Gruppe gemeinsam schreibt, werden Paywall-Erlöse sauber auf jede genannte Person aufgeteilt.\n\
paywalls-ledger-title = Leser-Freischaltungen & Paywall-Aktivität\n\
paywalls-ledger-sub = Von dir freigeschaltete Werke sowie bezahlte Freischaltungen deiner eigenen Geschichten.\n\
paywalls-empty = Noch keine Paywall-Verkäufe oder Leser-Freischaltungen verzeichnet.\n\
plans-title = Schreibzugang & Persönliche Geräte-Sync-Tarife\n\
plans-sub = Schreiben im Web ist kostenlos, Schreiben auf deinen eigenen Geräten ist kostenlos, und die Team-Synchronisierung zwischen Schreibenden ist immer kostenlos — selbst wenn eine Person im Web und eine andere offline auf dem Gerät arbeitet. Ein bezahlter Tarif gilt nur für den Abgleich deiner eigenen Geräte-Entwürfe mit deinem eigenen Web-Profil.\n\
plans-payment-rail-note = Gewählter Zahlungsweg\n\
plans-change-wallet-btn = Im Wallet konfigurieren →\n\
plans-free-title = Web, Gerät & Zusammenarbeit (Kostenlos)\n\
plans-free-desc = Kostenloses Schreiben im Web, kostenloses lokales Schreiben auf Geräten und kostenlose Team-Synchronisation.\n\
wallet-peer-prefix = ExoNovel-Dienst-Empfänger-Peer:\n\
wallet-currency-label = Lokale Währung\n\
wallet-rail-label = Standard-Zahlungsweg (AOTA)\n\
wallet-cur-usd = USD (9 $/Monat · 90 $/Jahr)\n\
wallet-cur-eur = EUR (9 €/Monat · 90 €/Jahr)\n\
wallet-cur-gbp = GBP (7 £/Monat · 70 £/Jahr)\n\
wallet-cur-pln = PLN (36 zł/Monat · 360 zł/Jahr)\n\
wallet-cur-ngn = NGN (13.500 ₦/Monat · 135.000 ₦/Jahr)\n\
wallet-cur-kes = KES (1.200 KSh/Monat · 12.000 KSh/Jahr)\n\
wallet-cur-inr = INR (750 ₹/Monat · 7.500 ₹/Jahr)\n\
wallet-cur-brl = BRL (45 R$/Monat · 450 R$/Jahr)\n\
wallet-rail-card = Karte / Lokales Zahlungsgateway\n\
wallet-rail-solana = Solana Pay / USDC\n\
wallet-rail-btc = Bitcoin Lightning (L402)\n\
wallet-rail-eth = Base / Arbitrum / Ethereum\n\
wallet-rail-mobile = Mobile Money / PIX / UPI\n\
wallet-free-current = Aktueller Tarif (Kostenlos)\n\
wallet-free-switch = Zu Kostenlos wechseln\n\
wallet-mo-title = Persönliche Sync Monatlich (9 $/Monat Äquiv.)\n\
wallet-mo-desc = Verschlüsselte Synchronisierung deiner eigenen Offline-Geräteentwürfe mit deinem eigenen Web-Profil.\n\
wallet-mo-active = Aktiv (Monatlich)\n\
wallet-mo-activate = 9 $/Monat aktivieren\n\
wallet-yr-title = Persönliche Sync Jährlich (90 $/Jahr Äquiv.)\n\
wallet-yr-desc = 2 Monate gratis · vollständige verschlüsselte Sync zwischen deinen eigenen Geräten und deinem Web-Profil.\n\
wallet-yr-active = Aktiv (Jährlich)\n\
wallet-yr-activate = 90 $/Jahr aktivieren\n\
ledger-th-type = Typ\n\
ledger-th-amount = Betrag\n\
ledger-th-cycle = Zyklus\n\
ledger-th-details = Details\n\
ledger-th-date = Datum\n\
personas-title = Künstlernamen & Personas\n\
personas-sub = Jede Persona besitzt einen eigenen kryptografischen Subspace-Schlüssel samt Avatar unter deiner Stammidentität.\n\
persona-default-writer = Autor\n\
persona-use-btn = Verwenden\n\
persona-edit-btn = Persona & Avatar bearbeiten\n\
persona-display-ph = Anzeigename\n\
persona-handle-ph = Handle (@kürzel)\n\
persona-bio-ph = Biografie\n\
persona-save-btn = Persona speichern\n\
persona-create-heading = Neue Persona erstellen\n\
persona-composer-label = Persona-Editor\n\
persona-display-label = Anzeigename der Persona\n\
persona-handle-label = Handle\n\
persona-bio-label = Biografie\n\
persona-create-btn = Persona erstellen\n\
langs-quick-title = Persönliche Schnellwechselsprachen\n\
langs-quick-sub = Wähle aus den { $count } unterstützten Sprachen diejenigen für die kompakte Kopfleiste und deinen Schreibeditor. Alle { $count } bleiben in den Präferenzen verfügbar.\n\
langs-pinned-ui-label = Angeheftete UI-Ausgabesprachen\n\
langs-pinned-input-label = Angeheftete Eingabesprachen\n\
langs-save-btn = Schnellwechsellisten speichern\n\
activity-notif-title = Aktivitäts-, Kollaborations- & Verkaufsbenachrichtigungen\n\
activity-notif-sub = Bestimme, welche Persona-Aktivitäten, Gruppeneinladungen, Paywall-Erlöse und Leserkäufe Benachrichtigungen auslösen.\n\
notif-earn-title = Autoren-Paywall-Einnahmen\n\
notif-earn-desc = Hinweis, wenn ein Leser deine bezahlten Werke freischaltet.\n\
notif-purch-title = Leserkäufe & Belege\n\
notif-purch-desc = Quittungen beim Kauf von Werken oder Paywalls anderer Autoren.\n\
notif-inv-title = Gruppeneinladungen & Rollenwechsel\n\
notif-inv-desc = Einladungen und Manager-Zuweisungen.\n\
notif-ref-title = Empfehlungs-Registrierungen\n\
notif-ref-desc = Hinweise, wenn sich jemand über deinen persönlichen Einladungslink registriert.\n\
notif-collab-title = Co-Autor- & Mitarbeiter-Notizen\n\
notif-collab-desc = Inline-Änderungen und Antworten in gemeinsamen Werken.\n\
notif-fork-title = Erwähnungen & Forks\n\
notif-fork-desc = Warnungen, wenn deine Bausteine mit Urhebernennung geforkt werden.\n\
activity-notif-save-btn = Aktivitätsbenachrichtigungen speichern\n\
profile-toast-persona-created = Persona erstellt\n\
profile-toast-persona-updated = Persona aktualisiert\n\
profile-msg-img-size = Bild darf maximal 2 MB groß sein.\n\
profile-toast-avatar-done = Persona-Avatar verarbeitet\n\
profile-toast-group-created = Gruppe erstellt\n\
profile-toast-role-updated = Mitgliedsrolle aktualisiert\n\
profile-toast-invite-copied = Einladungslink kopiert\n\
profile-toast-plan-updated = Sync-Tarif aktualisiert\n\
profile-toast-langs-saved = Sprach-Schnellwechsler gespeichert\n\
profile-toast-notif-saved = Aktivitätsbenachrichtigungen gespeichert\n\
cms-all = Alle\n\
cms-on-hold = Pausiert\n\
cms-ready = Bereit\n\
cms-accepted = Akzeptiert\n\
cms-proposed = Vorgeschlagen\n\
cms-search-placeholder = ADRs durchsuchen...\n\
cms-sidebar-title = MADR 4.0.0 CMS\n\
cms-records-count-suffix = Datensätze\n\
cms-hide = Ausblenden\n\
cms-show-explorer = Explorer einblenden\n\
cms-read-adr = ADR lesen\n\
cms-new-madr = + Neuer MADR 4.0\n\
cms-tooling-proposals = Tooling & Releases\n\
cms-inference-runtimes = KI-Inferenz-Laufzeiten\n\
cms-owner-tasks = Owner- & Ops-Aufgaben\n\
cms-connect-google-docs = Google Docs verbinden\n\
cms-backup-drive = Archiv auf Drive sichern\n\
cms-backup-title = Alle ExoNovel-Dokumente auf Google Drive sichern\n\
cms-backup-dest-default = Ziel: ExoNovel Docs/\n\
cms-backup-dest-prefix = Ziel: ExoNovel Docs/ auf\n\
cms-backup-fmt-gdoc = Google Docs (bearbeitbar)\n\
cms-backup-fmt-md = Markdown (.md)\n\
cms-backup-start = Backup starten\n\
cms-drive-synced-suffix = ist in Google Drive synchronisiert.\n\
cms-open-drive-btn = In Google Docs / Drive öffnen ↗\n\
cms-select-adr-prompt = Wähle einen Eintrag im linken Explorer aus.\n\
cms-words-suffix = Wörter\n\
cms-min-read-suffix = Min. Lesezeit\n\
cms-trans-canonical = Kanonisch (EN)\n\
cms-trans-translated = Übersetzt\n\
cms-trans-fallback-en = Englischer Fallback\n\
cms-save-gdoc-btn = In Google Docs speichern\n\
cms-save-md-btn = .md auf Drive sichern\n\
cms-edit-adr-btn = Im MADR CMS bearbeiten\n\
cms-deps-title = Zugrundeliegende Tooling-Abhängigkeiten & Blocker\n\
cms-deps-empty = Diesem ADR sind keine blockierenden Tooling-Abhängigkeiten zugeordnet.\n\
cms-deps-installed = installiert\n\
cms-deps-latest = aktuell\n\
cms-deps-req = erf.\n\
cms-deps-constraint-ph = >=0.4.0\n\
cms-deps-cap-ph = Blockierende Funktion...\n\
cms-deps-satisfied = Erfüllt\n\
cms-deps-link-btn = Abhängigkeit verknüpfen\n\
cms-editor-title-edit = MADR 4.0.0 Datensatz bearbeiten\n\
cms-editor-title-new = Neuen MADR 4.0.0 ADR erstellen\n\
cms-editor-context-label = MADR-Editor\n\
cms-field-title = Titel\n\
cms-field-rel-path = Relativer Pfad (z. B. docs/adr/010-short.md)\n\
cms-field-status = Status\n\
cms-field-makers = Entscheidungsträger\n\
cms-field-context = Kontext & Problemstellung\n\
cms-field-drivers = Entscheidungstreiber\n\
cms-field-outcome = Entscheidungsergebnis\n\
cms-field-raw-md = Vollständiges Markdown (optionale Überschreibung)\n\
cms-save-adr-btn = ADR speichern\n\
cms-status-opt-proposed = proposed\n\
cms-status-opt-on-hold = on-hold (wartet auf Tooling)\n\
cms-status-opt-ready = ready-to-build\n\
cms-status-opt-accepted = accepted\n\
cms-status-opt-deprecated = deprecated\n\
cms-status-opt-superseded = superseded\n\
cms-status-opt-rejected = rejected\n\
cms-on-this-page = Auf dieser Seite\n\
cms-tooling-catalog-title = Tooling-Katalog & Release-Scanner\n\
cms-tooling-catalog-sub = Deterministisches crates.io-Versionsmonitoring verknüpft mit Architekturentscheidungen.\n\
cms-run-scan = crates.io-Scan starten\n\
cms-th-tool = Tool\n\
cms-th-installed = Installiert\n\
cms-th-latest = Aktuell\n\
cms-th-purpose = Zweck\n\
cms-add-tool-heading = Weiteres Crate / Tool verfolgen\n\
cms-add-tool-key-ph = Schlüssel (z. B. reqwest)\n\
cms-add-tool-name-ph = Anzeigename\n\
cms-add-tool-pkg-ph = crates.io-Paket\n\
cms-add-tool-ver-ph = Installierte Version\n\
cms-add-tool-purpose-ph = Warum ExoNovel es benötigt\n\
cms-add-tool-btn = Tool hinzufügen\n\
cms-ai-providers-title = KI-Inferenzanbieter & aktive Modelle\n\
cms-ai-providers-sub = Konfigurierte lokale CLI-Laufzeit und verifizierte aktive Modelle dieser Umgebung.\n\
cms-refresh-models = Live-Modelle aktualisieren\n\
cms-ai-empty = Keine aktiven Inferenzanbieter in dieser Umgebung konfiguriert.\n\
cms-model-deprecated = Veraltet\n\
cms-model-cooldown = Abklingzeit\n\
cms-model-active = Aktiv\n\
cms-maturity-proposals-title = Reifegrad-Vorschläge\n\
cms-maturity-proposals-sub = Erzeuge Upgrade-Empfehlungen für verfolgte Abhängigkeiten und akzeptiere oder verwerfe Vorschläge.\n\
cms-generate-proposal = Vorschlag erzeugen\n\
cms-proposals-empty = Keine Vorschläge im gewählten Filter. Wähle oben ein Tool und klicke Vorschlag erzeugen.\n\
cms-proposal-filter-all = Alle\n\
cms-proposal-filter-open = Offen\n\
cms-proposal-filter-accepted = Akzeptiert\n\
cms-proposal-filter-dismissed = Verworfen\n\
cms-proposal-status-prefix = Status:\n\
cms-proposal-accept = Vorschlag akzeptieren\n\
cms-proposal-dismiss = Verwerfen\n\
cms-proposal-reopen = Wieder öffnen\n\
cms-proposal-rationale = Diagnose / Begründung:\n\
cms-owner-tasks-title = Externe Owner- & Ops-Checkliste\n\
cms-owner-tasks-sub = Aufgaben mit externen Konsolen oder Produktionsserver-Konfiguration. Nach Erledigung abhaken, um den Status in der Datenbank zu speichern.\n\
cms-task-done = Erledigt\n\
cms-task-pending = Offen\n\
cms-msg-redirecting-google = Weiterleitung zur Google-Zustimmung...\n\
cms-msg-saving-gdoc = Aktiver ADR wird in Google Docs gespeichert...\n\
cms-msg-saving-md = Aktiver ADR wird als .md auf Google Drive gesichert...\n\
cms-msg-save-failed = Speichern fehlgeschlagen.\n\
cms-toast-saved-drive = In Google Docs / Drive gespeichert\n\
cms-msg-backing-up-archive = Vollständiges ExoNovel Docs & ADR Archiv wird auf Google Drive gesichert (kann kurz dauern)...\n\
cms-msg-archive-failed = Archiv-Backup fehlgeschlagen.\n\
cms-toast-archive-backed-up = Archiv auf Google Drive gesichert\n\
cms-toast-task-done = Aufgabe als erledigt markiert\n\
cms-toast-task-reopened = Aufgabe wieder geöffnet\n\
cms-toast-task-failed = Aufgabe konnte nicht aktualisiert werden\n\
cms-msg-saving-adr = MADR 4.0.0 Datensatz wird gespeichert...\n\
cms-msg-missing-token = Sitzungs-Token fehlt.\n\
cms-toast-adr-saved = ADR im CMS gespeichert\n\
cms-toast-dep-linked = Tooling-Abhängigkeit mit ADR verknüpft\n\
cms-msg-scanning-crates = Deterministischer crates.io-Release-Scan läuft...\n\
cms-toast-scan-done = crates.io-Release-Katalog aktualisiert\n\
cms-msg-scan-failed = Scan fehlgeschlagen.\n\
cms-msg-refreshing-models = Live-Modelle über konfigurierte Inferenzanbieter werden aktualisiert...\n\
cms-toast-models-refreshed = Live-Anbietermodelle aktualisiert\n\
cms-msg-generating-proposal = Aktive Inferenz-Analyse für Vorschlag läuft...\n\
cms-toast-proposal-generated = Reifegrad-Vorschlag erstellt\n\
cms-toast-proposal-updated = Vorschlagsstatus aktualisiert\n\
cms-toast-tool-added = Tool zum Reifegrad-Katalog hinzugefügt\n\
cms-toast-copied = Text in Zwischenablage kopiert\n\
nav-group-account = Konto\n\
nav-group-workspace = Arbeitsbereich & Zustellung\n\
nav-group-admin = Verwaltung\n\
nav-group-writing = Schreiben & Zusammenarbeit\n\
nav-group-commerce = Abrechnung & Lesezugang\n\
nav-group-personalization = Personalisierung\n\
split-resize-aria = Navigationsleiste in der Breite anpassen\n\
groups-context-collab = Kollaborationskontext\n\
groups-context-readers = Leserkontext\n\
groups-context-custom = Eigene Gruppe\n\
groups-builtin-badge = Standard\n\
groups-auto-readers-hint = Eine Einladung zur Mitarbeit fügt auch automatisch zur Lesergruppe hinzu.\n\
groups-also-include-label = In der Einladung ebenfalls aufnehmen:\n\
groups-invite-readers-btn = Zu Lesern einladen\n\
notif-accept-btn = Annehmen\n\
notif-accepted-badge = Angenommen\n\
scratchpad-title-ph = Arbeitstitel oder Leitidee...\n\
scratchpad-body-ph = Schreibe hier in Echtzeit gemeinsam mit deinen Mitautorinnen und Mitautoren...\n\
scratchpad-collab-chip = Mitglieder\n\
scratchpad-invite-note-ph = Kurze Nachricht für die Einladung hinzufügen...\n\
scratchpad-send-invite-btn = Einladen\n\
scratchpad-invite-btn = Einladen\n\
scratchpad-invite-sent-toast = Scratchpad-Einladung gesendet\n\
scratchpad-readers-chk = Leser\n\
scratchpad-collab-chk = Mitwirkende\n\
scratchpad-collabs-toggle-aria = Mitgliederbereich umschalten\n\
scratchpad-owner-title = Eigentümer / Verwaltung\n\
scratchpad-invited-title = Eingeladen\n\
scratchpad-sync-active-aria = Live-Synchronisierung aktiv\n\
scratchpad-sync-idle-aria = Loro synchronisiert\n\
notif-invite-email-pref-title = Einladungen für Mitwirkende & Leser\n\
notif-invite-email-pref-desc = Benachrichtigungen und E-Mails beim Einladen neuer Teilnehmender senden.\n\
scratchpad-cancel-btn = Abbrechen\n\
scratchpad-no-candidates = Keine weiteren Autorinnen oder Autoren verfügbar.\n\
scratchpad-status-invited = eingeladen\n\
scratchpad-status-active = aktiv\n\
scratchpad-status-owner = Eigentümer\n\
scratchpad-in-collabs-badge = In Mitwirkende\n\
scratchpad-create-work-btn = Werk erstellen\n\
scratchpad-work-created-badge = Werk\n\
scratchpad-synced-label = Loro synchronisiert\n\
scratchpad-syncing-label = Loro wird synchronisiert...\n\
scratchpad-editing-suffix = schreibt gerade\n\
scratchpad-switcher-label = Aktives Scratchpad\n\
works-shared-empty = Es wurde noch kein gemeinsames Werk erstellt.\n\
works-collab-count-suffix = Mitwirkende\n\
guides-header-sub = Schritt-für-Schritt-Anleitungen für das gemeinsame Schreiben in Schule und Studium.\n\
guides-group-start = Erste Schritte\n\
guides-group-chapters = Kapitel\n\
nav-collapse-sidebar = Seitenleiste einklappen\n\
nav-expand-sidebar = Navigation einblenden\n\
status-away = Abwesend\n\
status-working = Arbeitet\n\
status-writing = Schreibt\n\
status-offline = Offline\n\
presence-section-title = Anwesenheitsstatus\n\
presence-show-profile = Status in meinem Profil anzeigen\n\
presence-current-label = Aktueller Status\n\
presence-manage-label = Eigene Statusliste\n\
presence-add-ph = Status hinzufügen (z. B. Brainstorming)...\n\
presence-add-btn = Status hinzufügen\n\
presence-toast-saved = Status aktualisiert\n\
profile-email-label = Konto-E-Mail\n\
profile-email-edit = E-Mail ändern\n\
profile-email-save = E-Mail speichern\n\
profile-email-ph = du@beispiel.de\n\
profile-email-toast-saved = E-Mail aktualisiert\n\
profile-email-unset = Keine E-Mail hinterlegt\n\
profile-referred-as = als\n\
profile-copy-did-aria = did:peer kopieren\n\
device-acct-switch-title = Konto auf diesem Gerät wechseln\n\
device-acct-active = Angemeldet\n\
device-acct-forget = Gemerktes Konto von diesem Gerät entfernen\n\
device-acct-switched = Konto gewechselt\n\
device-acct-forgotten = Gemerktes Konto entfernt\n\
device-acct-pending-did = Schlüssel ausstehend\n\
scratchpad-create-btn = Erstellen\n\
scratchpad-members-chip = Mitglieder\n\
scratchpad-in-members-badge = In Mitgliedern\n\
persona-current-badge = Aktuell\n\
profile-email-save-failed = E-Mail-Adresse konnte nicht aktualisiert werden.\n\
scratchpad-invite-trigger = Einladen...\n\
scratchpad-readers-label = Leser\n\
device-acct-add = Konto hinzufügen\n\
device-acct-switch-failed = Konto konnte nicht gewechselt werden\n\
scratchpad-create-menu-aria = Format zum Erstellen des Werks wählen\n\
persona-menu-aria = Aktive Schreib-Persona\n\
persona-active-label = Aktive Persona\n\
persona-manage-btn = Personas verwalten...\n\
profile-email-sso-locked = Vom Anmeldeanbieter verwaltet\n\
live-disconnected-aria = Livestream getrennt — Verbindung wird wiederhergestellt\n\
live-idle-aria = Mit Livestream verbunden (Ruhezustand)\n\
live-arriving-aria = Neue Community-Updates treffen ein\n\
scratchpad-occupancy-aria = Aktive Mitwirkende in diesem Dokument\n\
scratchpad-editing-title = bearbeitet Titel\n\
scratchpad-editing-body = bearbeitet Text\n\
scratchpad-joined-notice = ist dem Scratchpad beigetreten\n\
scratchpad-left-notice = hat das Scratchpad verlassen\n\
scratchpad-tenant-conflict = Konto hat sich während der Synchronisierung geändert; neu laden oder zurückwechseln, um es erneut zu versuchen.\n\
scratchpad-joined-toast = Gemeinsamem Dokument beigetreten\n\
scratchpad-invite-unavailable = Einladung zum Dokument konnte nicht geöffnet werden.\n\
profile-overview-invites-banner = Ausstehende Benachrichtigungen für Mitwirkende & Lesende\n\
profile-overview-invites-btn = In Gruppen & Einladungen prüfen\n\
profile-incoming-title = Eingehende Benachrichtigungen für Mitwirkende & Lesende\n\
profile-incoming-sub = Nimm Einladungen an, um live an einem Dokument mitzuschreiben oder als Lesender zu folgen.\n\
profile-incoming-empty = Derzeit keine offenen Benachrichtigungen für Mitwirkende oder Lesende.\n\
profile-incoming-accept-btn = Annehmen & öffnen\n\
profile-incoming-role-collaborator = Mitautor\n\
profile-incoming-role-reader = Lesender\n\
scratchpad-reading-prefix = Lesen\n\
scratchpad-writing-with-prefix = Schreiben mit\n\
scratchpad-readonly-badge = Schreibgeschützt\n",
        "ru" => "\
nav-sign-in = Войти\n\
nav-toggle-menu = Переключить меню навигации\n\
nav-privacy = Политика конфиденциальности\n\
nav-terms = Условия использования\n\
live-connection-title = Глобальное подключение к потоку реального времени\n\
ui-lang-aria = Язык интерфейса\n\
input-lang-aria = Язык ввода текста\n\
notifications-aria = Уведомления\n\
switch-persona = Сменить персону\n\
create-personas-prompt = Создайте персоны в своём профиле\n\
default-persona-label = Основная персона\n\
active-badge = Активна\n\
mark-all-read = Отметить все прочитанными\n\
mark-read = Отметить прочитанным\n\
no-notifications = Уведомлений пока нет.\n\
refresh-label = Обновить\n\
cancel-label = Отмена\n\
dismiss-label = Закрыть\n\
save-changes-short = Сохранить\n\
confirm-label = Подтвердить\n\
copy-text-label = Копировать текст\n\
pen-name-label = Псевдоним:\n\
pending-did-label = Ожидание did:peer\n\
workspace-desc = На вашем рабочем столе всегда под рукой всё, над чем вы работаете — от первого учебного рассказа до совместных вселенных и поэзии. Каждый персонаж, хронология, сцена и заметка закреплены за вашим авторским именем, чтобы вы могли свободно делиться идеями и всегда оставаться владельцем своей работы.\n\
btn-profile-billing = Профиль, персоны и оплата\n\
btn-connected-apps = Подключённые сервисы и Google Документы\n\
btn-open-cms = Открыть MADR Docs CMS\n\
workspace-key-label = Ключ рабочей области активной персоны (did:peer)\n\
choose-image-btn = Выбрать фото профиля\n\
persona-choose-avatar-btn = Выбрать аватар персоны\n\
desk-start-eyebrow = Новый проект\n\
desk-start-title = Что вы хотите написать сегодня?\n\
desk-starter-novel-hint = Готово на полке: План сюжета · Карточки персонажей · Глава 1 · Хронология мира.\n\
desk-starter-article-hint = Готово на полке: Тезис · Структура разделов · Заметки к источникам · Чистовик статьи.\n\
desk-starter-short-hint = Готово на полке: Завязка · Поворот сюжета · Акцент персонажа · Черновик сцены.\n\
desk-starter-script-hint = Готово на полке: Описание сцены · Актёры и реплики · Поэпизодник · Страницы сценария.\n\
desk-starter-poetry-hint = Готово на полке: Черновик строф · Заметки о ритме · Порядок сборника · Посвящение автора.\n\
desk-blocks-eyebrow = Строительные блоки истории\n\
desk-blocks-title = Ваша полка фрагментов сюжета\n\
desk-block-chars-title = Персонажи\n\
desk-block-chars-desc = Ведите профили героев, соперников и их предыстории — приглашайте персонажа друга в сцену с сохранением авторства.\n\
desk-block-plots-title = Сюжеты\n\
desk-block-plots-desc = Намечайте поворотные точки, биты глав и интриги, чтобы история развивалась плавно от начала до финала.\n\
desk-block-timelines-title = Хронологии\n\
desk-block-timelines-desc = Выстраивайте последовательность событий и предысторий — удобно для детективов, циклов и учебных проектов.\n\
desk-block-themes-title = Темы\n\
desk-block-themes-desc = Фиксируйте главные вопросы, настроения и мотивы произведения, чтобы соавторы держали единый тон.\n\
desk-scratchpad-eyebrow = Черновик\n\
desk-scratchpad-label = Блокнот быстрых идей\n\
desk-scratchpad-title = Запишите быструю идею\n\
desk-note-title-label = Рабочее название или подсказка\n\
desk-note-title-ph = напр. Дождь на ступенях библиотеки...\n\
desk-note-body-label = Первые строки или набросок сцены\n\
desk-note-body-ph = Напишите пару предложений, диалог или переключите язык письма выше...\n\
desk-note-keep-btn = Закрепить на столе\n\
desk-note-clear-btn = Очистить\n\
desk-note-pinned-msg = Идея закреплена на вашем столе в этой сессии\n\
guides-eyebrow = Dear World · Руководства\n\
guides-sidebar-title = Начало работы\n\
guides-sidebar-sub = Пошаговые руководства для старшеклассников и студентов, осваивающих совместное творчество в ExoNovel.\n\
guides-open-desk-btn = Перейти к столу\n\
guides-signin-btn = Войдите, чтобы начать писать\n\
guides-loading = Открываем руководство Dear World...\n\
guides-empty = Выберите главу руководства слева.\n\
toast-did-copied = did:peer ID скопирован\n\
toast-switched-persona = Персона переключена\n\
oauth-connected-google = Google Диск и Документы успешно подключены.\n\
theme-system-label = Системная тема\n\
theme-light-label = Светлая тема\n\
theme-dark-label = Тёмная тема\n\
fullscreen-enter-label = Полный экран\n\
fullscreen-exit-label = Выйти из полного экрана\n\
fullscreen-unavailable = Полноэкранный режим недоступен в этом браузере или окне.\n\
role-admin = Администратор\n\
role-moderator = Модератор\n\
role-user = Пользователь\n\
status-reader = Читатель\n\
status-pending = Ожидает\n\
status-suspended = Заблокирован\n\
status-restricted = Ограничен\n\
status-manager = Менеджер\n\
status-member = Участник\n\
landing-eyebrow = ExoNovel · Веб, ПК и мобильные\n\
landing-title-row1 = Совместное литературное творчество\n\
landing-title-row2 = Где авторы владеют своими текстами\n\
landing-title-row3 = ...по самой архитектуре!\n\
landing-lead = ExoNovel — это платформа совместного писательского творчества и локальной публикации для авторов, соавторов и литературных команд. Пишите романы, эссе, рассказы, сценарии и стихи вместе, сохраняя криптографическое авторство своих рукописей.\n\
landing-cta = Войти в ExoNovel\n\
landing-cap-aria = Возможности платформы\n\
landing-prev-slide = Предыдущий слайд\n\
landing-next-slide = Следующий слайд\n\
slide-1-tab = Ваши тексты — ваши права\n\
slide-1-title = Творите вместе, оставаясь владельцем каждой своей идеи\n\
slide-1-p1 = ExoNovel — это пространство, где можно писать в одиночку или объединяться с друзьями и группами в реальном времени. Вместо путаницы в общих файлах каждый персонаж, сюжетная линия, хронология, тема и сцена закрепляются за своим создателем — вместе с вашими комментариями.\n\
slide-1-p2 = Совместная работа никогда не лишает вас прав. Вы решаете, что остаётся приватным, что группа может редактировать вместе и что другие авторы могут заимствовать с указанием вашего децентрализованного имени.\n\
slide-2-tab = Один автор — много персон\n\
slide-2-title = Одна учётная запись, сколько угодно персон\n\
slide-2-p1 = Разные жанры не должны заставлять вас заводить отдельные аккаунты. Создавайте сколько угодно персон со своим именем, биографией и аватаром — и публикуйте или обсуждайте тексты от выбранного псевдонима.\n\
slide-2-p2 = Переключайте персоны мгновенно, сохраняя проекты, чаты и аудиторию в порядке под единым криптографическим ключом P2P.\n\
slide-3-tab = Пишите везде\n\
slide-3-title = Онлайн и офлайн на всех ваших устройствах\n\
slide-3-p1 = Пишите в браузере или без интернета в бесплатных приложениях для Linux, macOS, Windows, Android и iOS. Обмен правками с соавторами всегда бесплатен, а личная зашифрованная синхронизация между вашими устройствами и веб-профилем доступна за небольшую подписку.\n\
slide-3-p2 = Начните сцену с телефона в дороге, доработайте главу на ноутбуке позже и синхронизируйте вручную или автоматически между всеми экранами.\n\
slide-4-tab = Подключайте своё\n\
slide-4-title = Связывайте свои инструменты и сохраняйте свободу\n\
slide-4-p1 = Ваши тексты не должны быть заперты внутри одного сервиса. Выбирайте удобный вход, форматы и подключайте внешние хранилища для резервных копий и экспорта.\n\
slide-4-p2 = Все инструменты в ExoNovel работают сообща без привязки к одному провайдеру.\n\
landing-modes-title = В браузере, на устройстве и вместе\n\
landing-modes-sub = Пишите бесплатно в браузере и на своих устройствах. Совместная работа с другими авторами синхронизируется бесплатно, а подписка нужна только для личной синхронизации ваших собственных устройств с вашим веб-профилем.\n\
mode-free-badge = Бесплатно навсегда\n\
mode-free-title = В вебе и на устройстве\n\
mode-free-desc = Создавайте произведения и работайте вместе с командой в браузере и бесплатных приложениях для Linux, macOS, Windows, Android и iOS.\n\
mode-monthly-badge = Личная синхронизация\n\
mode-monthly-title = Личная синхронизация — $9 / мес.\n\
mode-monthly-desc = Сквозное шифрование черновиков между вашими офлайн-устройствами и веб-профилем ($9/мес в эквиваленте).\n\
mode-annual-badge = Годовая подписка\n\
mode-annual-title = Личная синхронизация — $90 / год\n\
mode-annual-desc = Полная автоматическая синхронизация ваших устройств и веб-профиля (два месяца бесплатно при годовой оплате).\n\
landing-formats-title = Выберите формат и начинайте\n\
landing-formats-sub = Роман, учебное эссе или короткий сценарий — начните с чистой структуры, созданной под ваш жанр.\n\
format-novel-title = Романы\n\
format-novel-desc = Выстраивайте целые миры, персонажей, сюжетные линии и главы в едином месте.\n\
format-article-title = Статьи и нон-фикшн\n\
format-article-desc = Превращайте заметки и исследования в чёткие эссе, статьи и учебные работы.\n\
format-short-title = Рассказы\n\
format-short-desc = Отточите завязку, поворот и финал для малой прозы и авторских сборников.\n\
format-screenplay-title = Сценарии\n\
format-screenplay-desc = Пишите сцены и реплики в привычной кинематографической разметке.\n\
format-poetry-title = Поэзия\n\
format-poetry-desc = Берегите ритм, строфы и переносы строк от одного стихотворения до целой книги.\n\
signin-back-home = ← Назад\n\
signin-title = Вход в ExoNovel\n\
signin-subtitle = Подтвердите личность для получения вашего ключа did:peer и доступа к рабочему столу.\n\
signin-checking-session = Проверка текущей сессии...\n\
signin-invite-badge = Личное приглашение\n\
signin-invited-group = пригласил(а) вас присоединиться к группе в ExoNovel:\n\
signin-invited-platform = пригласил(а) вас в ExoNovel.\n\
signin-create-heading = Создать аккаунт\n\
signin-continue-heading = Продолжить в ExoNovel\n\
signin-or-email = или по эл. почте\n\
signin-name-label = Имя\n\
signin-email-label = Эл. почта\n\
signin-password-label = Пароль\n\
signin-authenticating = Выполнение входа...\n\
signin-create-btn = Создать аккаунт\n\
signin-submit-btn = Войти\n\
signin-have-account = Уже есть аккаунт? Войти\n\
signin-need-account = Нет аккаунта? Зарегистрироваться\n\
signin-auth-failed = Ошибка аутентификации.\n\
footer-brand-prefix = ExoNovel от\n\
privacy-page-title = Политика конфиденциальности — ExoNovel\n\
privacy-effective = Дата вступления в силу и последнего обновления: 24 ноября 2026 г.\n\
privacy-heading = Политика конфиденциальности ExoNovel\n\
privacy-intro = ExoNovel (https://exonovel.exosystems.net) — платформа совместного писательского творчества, управляемая Exosystems (https://exosystems.net). Здесь описано, как собираются, используются и защищаются данные аккаунта и данные Google API.\n\
privacy-s1-title = 1. Какие данные мы собираем\n\
privacy-s1-intro = Мы собираем только сведения, необходимые для аутентификации, работы пространства совместного письма и явно подключённых вами функций:\n\
privacy-s1-google-label = Данные входа через Google (openid, email, profile): \n\
privacy-s1-google-body = Подтверждённый адрес почты, отображаемое имя, фотография профиля и язык.\n\
privacy-s1-drive-label = Необязательные данные Google Диска: \n\
privacy-s1-drive-body = Запрашиваются только при явном подключении Google Диска в Настройках для резервного копирования ваших документов Markdown и Google Документов.\n\
privacy-s1-profile-label = Данные профиля автора: \n\
privacy-s1-profile-body = Имя, псевдоним, биография, сайт, часовой пояс, языковые настройки, варианты аватаров (64px/256px/1024px WebP/JPEG) и публичный ключ did:peer.\n\
privacy-s1-works-label = Рукописи и совместная работа: \n\
privacy-s1-works-body = Произведения, заметки мира, персоны, членство в группах и приглашения, которые вы создаёте или открываете другим.\n\
privacy-s1-sec-label = Безопасность и диагностика: \n\
privacy-s1-sec-body = Метки времени входа, IP-адрес и технические журналы защиты от несанкционированного доступа.\n\
privacy-s2-title = 2. Cookies и хранилище браузера\n\
privacy-s2-body = ExoNovel использует строго необходимые HttpOnly cookie для сессии и временное хранилище приглашений без сторонних рекламных трекеров.\n\
privacy-s3-title = 3. Как используются данные\n\
privacy-s3-li1 = Аутентификация сессии и сопоставление ключа did:peer.\n\
privacy-s3-li2 = Отображение выбранной персоны, аватара и языкового направления (включая RTL).\n\
privacy-s3-li3 = Работа совместных групп и атрибуция соавторов.\n\
privacy-s3-li4 = Пользовательское резервное копирование в Google Диск.\n\
privacy-s3-li5 = Отправка служебных писем с notes@exosystems.net, noreply@exosystems.net или support@exosystems.net.\n\
privacy-s3-li6 = Предотвращение злоупотреблений и защита безопасности.\n\
privacy-s4-title = 4. Политика данных Google API (Limited Use)\n\
privacy-s4-intro = Использование и передача данных Google API соответствует политике Google API Services User Data Policy, включая требования Limited Use.\n\
privacy-s4-li1-label = Без продажи и рекламы: \n\
privacy-s4-li1-body = Мы никогда не продаём и не передаём ваши данные и тексты брокерам или рекламным сетям.\n\
privacy-s4-li2-label = Без обучения общих ИИ-моделей: \n\
privacy-s4-li2-body = Мы не используем файлы Google Диска или ваши личные рукописи для обучения общих моделей ИИ.\n\
privacy-s4-li3-label = Без генерации изображений и строгий запрет AI NCII: \n\
privacy-s4-li3-body = ExoNovel не генерирует изображения, видео или звук и запрещает любой неконсенсуальный контент.\n\
privacy-s4-li4-label = Ограничение доступа персонала: \n\
privacy-s4-li4-body = Сотрудники Exosystems не просматривают ваши закрытые файлы и тексты без вашего согласия или требований безопасности и закона.\n\
privacy-s5-title = 5. Хранение и шифрование данных\n\
privacy-s5-body = Трафик защищён HTTPS/TLS; веб-данные хранятся в управляемом PostgreSQL, а P2P-синхронизация через Willow и iroh шифруется на устройстве до ретрансляции.\n\
privacy-s6-title = 6. Отзыв доступа и удаление данных\n\
privacy-s6-li1-label = Отзыв Google Диска: \n\
privacy-s6-li1-body = Вы можете отозвать доступ в разделе Предпочтения -> Подключённые сервисы или на https://myaccount.google.com/permissions.\n\
privacy-s6-li2-label = Экспорт и удаление аккаунта: \n\
privacy-s6-li2-body = Напишите на support@exosystems.net или exonomyapp@gmail.com для полного экспорта или удаления данных в течение 30 дней.\n\
privacy-s7-title = 7. Сроки хранения и возраст\n\
privacy-s7-body = Данные хранятся, пока активен аккаунт; сервис не предназначен для детей младше 13 лет (или 16 лет по местному праву).\n\
privacy-s8-title = 8. Контакты\n\
privacy-s8-body = Вопросы по конфиденциальности направляйте на support@exosystems.net или exonomyapp@gmail.com.\n\
terms-page-title = Условия использования — ExoNovel\n\
terms-effective = Дата вступления в силу и последнего обновления: 24 ноября 2026 г.\n\
terms-heading = Условия использования ExoNovel\n\
terms-intro = Используя ExoNovel (https://exonovel.exosystems.net), вы соглашаетесь с настоящими Условиями использования и Политикой конфиденциальности (/privacy).\n\
terms-s1-title = 1. Право собственности на произведения\n\
terms-s1-body = Вы сохраняете полные авторские права на все рукописи, персонажей, заметки и сценарии, созданные в ExoNovel.\n\
terms-s2-title = 2. Аккаунты, ключи и правила\n\
terms-s2-body = Вы несёте ответственность за сохранность учётных данных и ключей did:peer и подтверждаете достижение минимального возраста.\n\
terms-s3-title = 3. Запрещённый контент\n\
terms-s3-intro = ExoNovel строго соблюдает правила Google APIs и запрещает противоправный контент:\n\
terms-s3-li1-label = Полный запрет AI NCII: \n\
terms-s3-li1-body = Запрещено создавать, загружать или распространять неконсенсуальные интимные изображения и дипфейки.\n\
terms-s3-li2-label = Незаконные материалы и злоупотребления: \n\
terms-s3-li2-body = CSAM, домогательства, разжигание ненависти и нарушение авторских прав влекут немедленную блокировку.\n\
terms-s4-title = 4. Подключённые внешние сервисы\n\
terms-s4-body = Внешние интеграции вроде Google Диска включаются только по вашему разрешению и могут быть отключены в любой момент.\n\
terms-s5-title = 5. Доступность и контакты\n\
terms-s5-body = Контакты службы поддержки: support@exosystems.net и exonomyapp@gmail.com.\n\
preferences-subtitle = Предпочтения аккаунта, языков, обзора синхронизации и каналов уведомлений (покупки, платный доступ и тарифы находятся в Профиле).\n\
preferences-nav-aria = Разделы предпочтений\n\
sec-account = Аккаунт и суверенная личность\n\
sec-connected-apps = Подключённые сервисы и Google Документы\n\
sec-appearance-langs = Языки ({ $count })\n\
sec-sync-storage = Веб, устройства и командный синк\n\
sec-notifications = Каналы уведомлений\n\
sec-admin-allowlist = Доступ к Документам и аккаунты\n\
account-title = Аккаунт и суверенная личность\n\
save-account-btn = Сохранить настройки аккаунта\n\
upload-avatar-label = Загрузить фото профиля (WebP 64px / 256px / 1024px)\n\
root-identity-label = Корневая личность (did:peer)\n\
display-name-label = Отображаемое имя\n\
pen-name-field-label = Псевдоним по умолчанию\n\
website-label = Веб-сайт\n\
location-label = Местоположение и часовой пояс\n\
preferred-format-label = Предпочитаемый формат письма\n\
timezone-label = Часовой пояс\n\
author-bio-label = Об авторе\n\
format-opt-novel = Романы\n\
format-opt-article = Статьи и нон-фикшн\n\
format-opt-short = Рассказы\n\
format-opt-screenplay = Сценарии\n\
format-opt-poetry = Поэзия\n\
appearance-title = Двухъязычная архитектура ({ $count } языков)\n\
appearance-desc = Язык интерфейса управляет меню, навигацией и направлением макета (автоматическое RTL для арабского, иврита и персидского). Язык письма независимо управляет редакторами.\n\
offline-packs-title = Децентрализованные офлайн-пакеты языков\n\
offline-packs-desc = Клиенты ExoNovel загружают выбранные языковые пакеты напрямую из публичного пространства имён Willow:\n\
save-theme-lang-btn = Сохранить языковые настройки\n\
sync-title = Письмо в вебе, на устройстве и совместный синк\n\
sync-sub = Используйте ExoNovel бесплатно в браузере и офлайн на устройствах. Совместная синхронизация между писателями бесплатна везде.\n\
sync-m1-title = В браузере (Бесплатно)\n\
sync-m1-desc = Облачное пространство в любом браузере с живой совместной работой.\n\
sync-m2-title = На устройстве (Бесплатно)\n\
sync-m2-desc = Хранение offline-first на Windows, macOS, Linux, Android и iOS.\n\
sync-m3-title = Синхронизация своих устройств ($9/мес · $90/год)\n\
sync-m3-desc = Сквозное шифрование ваших черновиков между личными устройствами и веб-профилем.\n\
sync-collab-title = Совместная работа с другими авторами бесплатна везде\n\
sync-collab-desc = Синхронизация между соавторами работает автоматически и бесплатно независимо от того, кто использует браузер, а кто — приложение. Оплачивается только синхронизация собственных устройств с вашим веб-профилем.\n\
sync-zk-title = Криптографическая приватность Zero-Knowledge\n\
sync-zk-desc = Все общие и синхронизируемые черновики шифруются отправителем перед передачей через ретранслятор.\n\
sync-manage-in-profile = Тарифы синхронизации в Профиле →\n\
notif-channels-title = Мультиплатформенные каналы доставки\n\
notif-email-prefix = Служба писем (notes@exosystems.net)\n\
notif-email-active = · Доставка писем активна\n\
notif-email-unset = · Учётные данные почты не настроены\n\
notif-send-test = Отправить тестовое уведомление и письмо\n\
notif-in-app-title = Лента в приложении и колокольчик\n\
notif-in-app-desc = Мгновенная доставка по потоку реального времени.\n\
notif-web-push-title = Браузерные уведомления\n\
notif-web-push-desc = Системные уведомления через API браузера.\n\
notif-native-push-title = Нативные Push-устройства (UnifiedPush, FCM, APNs, WNS, Linux)\n\
notif-email-title = Почтовые уведомления (Заметки от ExoNovel)\n\
notif-digest-label = Частота дайджеста писем\n\
notif-digest-instant = Мгновенные письма\n\
notif-digest-daily = Ежедневный дайджест\n\
notif-digest-off = Почта отключена\n\
notif-security-title = Предупреждения входа и безопасности\n\
notif-security-desc = Уведомлять при входе вашей личности с нового устройства.\n\
notif-maturity-title = Оповещения сканера версий\n\
notif-maturity-desc = Уведомлять о новых релизах отслеживаемых зависимостей.\n\
notif-save-btn = Сохранить настройки каналов\n\
devices-title = Зарегистрированные Push-точки устройств (AOTA)\n\
devices-sub = Поддерживаются UnifiedPush, FCM, APNs, WNS и Web Push.\n\
device-platform-label = Платформа\n\
device-transport-label = Транспорт Push\n\
device-label-field = Название устройства\n\
device-token-label = URL конечной точки или токен устройства\n\
device-token-ph = https://push.example.org/... или токен FCM/APNs\n\
device-register-btn = Зарегистрировать устройство\n\
device-th-label = Название\n\
device-th-platform = Платформа\n\
device-th-transport = Транспорт\n\
device-th-last-seen = Активность\n\
device-plat-android = Android\n\
device-plat-ios = iOS\n\
device-plat-linux = Linux\n\
device-plat-macos = macOS\n\
device-plat-windows = Windows\n\
device-plat-web = Веб-браузер\n\
device-tr-unifiedpush = UnifiedPush (открытый стандарт)\n\
device-tr-fcm = FCM (Firebase Cloud Messaging)\n\
device-tr-apns = APNs (Apple Push Notification service)\n\
device-tr-wns = WNS (Windows Push Notification Services)\n\
device-tr-webpush = Web Push (VAPID)\n\
admin-allowlist-title = Список доступа к документации\n\
admin-allowlist-sub = Определяет права просмотра MADR 4.0.0 CMS. Нажмите на любой did:peer ниже для подстановки.\n\
admin-grant-ph = did:peer:4z... или эл. почта\n\
admin-note-ph = Заметка\n\
admin-save-access-btn = Сохранить доступ\n\
admin-th-user = Пользователь\n\
admin-th-email = Эл. почта\n\
admin-th-status = Статус\n\
admin-th-actions = Действия\n\
admin-remove-btn = Удалить\n\
admin-owner-badge = Владелец\n\
admin-accounts-title = Зарегистрированные аккаунты и роли\n\
admin-th-role = Роль\n\
admin-th-did-populate = did:peer (нажмите для выбора)\n\
admin-th-provider = Провайдер\n\
admin-display-name-ph = Отображаемое имя\n\
admin-pen-name-ph = Псевдоним\n\
admin-save-account-btn = Сохранить изменения аккаунта\n\
preferences-msg-avatar-size = Размер файла аватара не должен превышать 2 МБ.\n\
preferences-msg-avatar-processing = Обработка размеров аватара...\n\
preferences-msg-avatar-saved = Аватар сохранён.\n\
preferences-msg-saved = Предпочтения сохранены.\n\
preferences-toast-saved = Предпочтения сохранены\n\
preferences-toast-notif-saved = Каналы уведомлений обновлены\n\
preferences-toast-device-reg = Устройство зарегистрировано\n\
preferences-toast-test-sent = Тестовое уведомление и письмо отправлены\n\
preferences-msg-allowlist-updated = Список доступа обновлён.\n\
preferences-toast-tier-updated = Уровень доступа обновлён\n\
preferences-toast-entry-removed = Запись удалена из списка\n\
preferences-msg-account-updated = Аккаунт обновлён.\n\
preferences-toast-perm = Разрешение уведомлений в браузере:\n\
connected-apps-title = Подключённые сервисы и Google Документы\n\
connected-apps-desc = Основной вход использует минимальные права (openid, email, profile). Подключите Google Диск и Документы здесь для резервного копирования ваших рукописей и ADR.\n\
google-drive-docs-title = Google Диск и Google Документы\n\
connect-google-btn = Подключить Google Диск и Документы\n\
reconnect-google-btn = Переподключить Google\n\
disconnect-revoke-btn = Отключить и отозвать\n\
status-connected = Подключено\n\
status-not-connected = Не подключено\n\
status-revoked = Отозвано\n\
conn-primary-signin-title = Основные способы входа (только идентификация)\n\
conn-loading-accounts = Загрузка привязанных аккаунтов...\n\
conn-session-auth = Аутентификация через активную сессию.\n\
conn-signin-linked = Вход привязан\n\
conn-scopes-prefix = Права:\n\
conn-auth-acct-fallback = Авторизованный аккаунт Google\n\
conn-drive-optional-desc = Необязательное разрешение для работы с выбранными файлами (drive.file) и экспорта.\n\
conn-revoke-confirm-msg = Отозвать токены Google Диска и Документов? Основной вход в ExoNovel сохранится.\n\
conn-revoke-confirm-btn = Подтвердить отзыв\n\
conn-redirect-configured = OAuth Redirect URI (настроен у провайдера)\n\
conn-redirect-missing = Требуются серверные ключи Google OAuth\n\
conn-copy-uri-btn = Копировать URI\n\
conn-toast-uri-copied = Redirect URI скопирован\n\
drive-ws-title = Пространство Google Документов и Диска\n\
drive-ws-sub = Создавайте редактируемые Google Документы из Markdown, просматривайте папки и управляйте корзиной.\n\
drive-new-doc-btn = + Новый Google Документ\n\
drive-new-folder-btn = + Новая папка\n\
drive-viewing-trash = Корзина\n\
drive-trash-btn = Корзина\n\
drive-refresh-files = Обновить файлы\n\
drive-ready-suffix = готов в Google Документах.\n\
drive-open-gdocs = Открыть в Google Документах ↗\n\
drive-new-folder-ph = Название новой папки...\n\
drive-create-folder-btn = Создать папку\n\
drive-doc-title-label = Название документа\n\
drive-doc-title-ph = Глава 1 — План\n\
drive-target-fmt-label = Целевой формат\n\
drive-fmt-gdoc = Google Документ (редактируемый)\n\
drive-fmt-md = Markdown (.md)\n\
drive-md-content-label = Текст Markdown\n\
drive-md-content-ph = # Заголовок — Напишите сцену или заметки...\n\
drive-save-btn = Сохранить в Google Документы / Диск\n\
drive-my-drive-root = Мой Диск\n\
drive-search-ph = Поиск на Диске...\n\
drive-search-btn = Найти\n\
drive-loading-files = Загрузка файлов с Google Диска...\n\
drive-th-name = Название\n\
drive-th-type = Тип\n\
drive-th-modified = Изменён\n\
drive-th-actions = Действия\n\
drive-mime-folder = Папка\n\
drive-mime-gdoc = Google Документ\n\
drive-mime-gsheet = Google Таблица\n\
drive-mime-gslides = Google Презентация\n\
drive-mime-md = Markdown (.md)\n\
drive-mime-txt = Текст\n\
drive-mime-file = Файл\n\
drive-save-inline = Сохранить\n\
drive-open-doc-btn = Открыть ↗\n\
drive-open-btn = Открыть ↗\n\
drive-preview-btn = Предпросмотр\n\
drive-rename-btn = Переименовать\n\
drive-restore-btn = Восстановить\n\
drive-delete-forever-btn = Удалить навсегда\n\
drive-trash-item-btn = В корзину\n\
drive-confirm-perm-delete = Подтвердить удаление навсегда?\n\
drive-empty-files = Файлов пока нет. Нажмите «+ Новый Google Документ».\n\
drive-close-preview = Закрыть просмотр\n\
drive-toast-doc-copied = Содержимое документа скопировано\n\
conn-msg-list-err = Не удалось получить список файлов Google Диска.\n\
conn-msg-load-err = Не удалось загрузить подключённые сервисы.\n\
conn-msg-revoking = Отключение и отзыв токенов Google...\n\
conn-msg-revoked = Google Диск и Документы отключены.\n\
conn-toast-revoked = Доступ Google Диска отозван\n\
conn-msg-revoke-err = Ошибка отзыва токенов Google.\n\
conn-msg-creating-folder = Создание папки...\n\
conn-toast-folder-created = Папка создана на Google Диске\n\
conn-msg-folder-err = Не удалось создать папку.\n\
conn-msg-doc-required = Укажите название и текст Markdown.\n\
conn-msg-converting-gdoc = Преобразование Markdown в Google Документ...\n\
conn-msg-uploading-md = Загрузка файла Markdown на Google Диск...\n\
conn-toast-doc-saved = Документ сохранён в Google Документы / Диск\n\
conn-msg-preview-err = Ошибка предпросмотра.\n\
conn-toast-item-updated = Элемент Диска обновлён\n\
conn-msg-action-err = Не удалось выполнить действие.\n\
tab-overview = Обзор\n\
tab-works = Произведения\n\
tab-groups = Группы и приглашения\n\
tab-wallet = Кошелёк\n\
tab-paywalls = Платное чтение\n\
tab-plans = Тарифы\n\
tab-personas = Персоны\n\
tab-langs-alerts = Языки и уведомления\n\
profile-tabs-aria = Разделы профиля\n\
profile-overview-title = Обзор публичной авторской личности\n\
profile-overview-desc = Ваша корневая суверенная личность объединяет произведения, персоны, приглашения, выплаты автору и покупки читателей.\n\
active-persona-label = Активная персона\n\
profile-sync-plan-label = План синхронизации:\n\
personas-label = Персоны\n\
groups-label = Группы\n\
referrals-label = Приглашённые\n\
profile-referred-by = В ExoNovel по приглашению:\n\
profile-personas-unit = рабочих ключей\n\
profile-groups-unit = совместных групп\n\
profile-referrals-unit = авторов присоединилось\n\
works-title = Созданные и форкнутые произведения\n\
works-desc = Каждая рукопись хранит совместную историю Loro CRDT и права Willow Meadowcap для вашей активной персоны.\n\
works-novels-title = Романы и сериалы\n\
works-novels-desc = Главы и сцены с бесплатным открытым доступом или платными уровнями.\n\
works-scripts-title = Сценарии и поэзия\n\
works-scripts-desc = Многоязычный редактор ({ $count } языков + RTL) с живыми курсорами соавторов.\n\
groups-title = Группы и менеджеры\n\
groups-composer-label = Создание группы\n\
groups-name-label = Название группы\n\
groups-name-ph = напр. Редакторы антологии\n\
groups-desc-label = Описание\n\
groups-desc-ph = Над чем работает группа\n\
groups-create-btn = Создать группу\n\
groups-invite-btn = Пригласить в группу\n\
groups-set-member-btn = Сделать участником\n\
groups-assign-mgr-btn = Назначить менеджером\n\
invites-title = Приглашения и рефералы\n\
invites-sub = Приглашайте авторов и отслеживайте регистрации.\n\
invites-create-btn = Создать ссылку-приглашение\n\
invites-th-scope = Область приглашения\n\
invites-th-link = Ссылка\n\
invites-th-uses = Использований\n\
invites-th-created = Создано\n\
invites-scope-general = Общее приглашение в ExoNovel\n\
wallet-tab-title = Подключённые кошельки и способы оплаты\n\
wallet-tab-sub = Выбирайте, как получать выплаты от читателей и оплачивать синхронизацию устройств.\n\
wallet-selected-rail-title = Активный способ расчёта\n\
wallet-selected-rail-desc = Используется для личной синхронизации и авторских выплат.\n\
wallet-card-desc = Банковские карты, Apple Pay, Google Pay и местные валюты.\n\
wallet-solana-desc = Мгновенные выплаты авторам и разблокировки в USDC.\n\
wallet-btc-desc = Недорогие счета Lightning для микроплатежей и подписок.\n\
ledger-wallet-title = Операции и квитанции кошелька\n\
ledger-wallet-sub = Полная история начислений автора, покупок читателя и списаний синхронизации.\n\
paywalls-title = Авторский платный доступ\n\
paywalls-sub = Решайте, какие главы остаются бесплатными, а какие открываются после оплаты — с автоматическим распределением между соавторами.\n\
paywalls-free-tier-title = Бесплатные публичные главы\n\
paywalls-free-tier-desc = Открывайте первые главы или целые книги всем читателям.\n\
paywalls-unlock-title = Платный доступ к главам и книгам\n\
paywalls-unlock-desc = Устанавливайте цену в удобной валюте через карты и криптокошельки.\n\
paywalls-splits-title = Распределение долей соавторов\n\
paywalls-splits-desc = Выручка в группе прослеживается до каждого указанного создателя.\n\
paywalls-ledger-title = Активность разблокировок и платного доступа\n\
paywalls-ledger-sub = Ваши покупки как читателя и платные открытия ваших произведений.\n\
paywalls-empty = Операций платного доступа пока нет.\n\
plans-title = Доступ к письму и тарифы синхронизации устройств\n\
plans-sub = Письмо в браузере и на устройстве бесплатно, совместная работа между авторами тоже всегда бесплатна. Платный тариф нужен лишь для синхронизации ваших собственных офлайн-устройств с веб-профилем.\n\
plans-payment-rail-note = Выбранный способ оплаты\n\
plans-change-wallet-btn = Настроить в Кошельке →\n\
plans-free-title = Веб, устройство и соавторство (Бесплатно)\n\
plans-free-desc = Бесплатное письмо в вебе, на устройстве и совместная синхронизация с командой.\n\
wallet-peer-prefix = Получатель сервиса ExoNovel:\n\
wallet-currency-label = Местная валюта\n\
wallet-rail-label = Способ оплаты по умолчанию (AOTA)\n\
wallet-cur-usd = USD ($9/мес · $90/год)\n\
wallet-cur-eur = EUR (€9/мес · €90/год)\n\
wallet-cur-gbp = GBP (£7/мес · £70/год)\n\
wallet-cur-pln = PLN (36 zł/мес · 360 zł/год)\n\
wallet-cur-ngn = NGN (₦13,500/мес · ₦135,000/год)\n\
wallet-cur-kes = KES (KSh 1,200/мес · KSh 12,000/год)\n\
wallet-cur-inr = INR (₹750/мес · ₹7,500/год)\n\
wallet-cur-brl = BRL (R$45/мес · R$450/год)\n\
wallet-rail-card = Карта / локальный платёжный шлюз\n\
wallet-rail-solana = Solana Pay / USDC\n\
wallet-rail-btc = Bitcoin Lightning (L402)\n\
wallet-rail-eth = Base / Arbitrum / Ethereum\n\
wallet-rail-mobile = Мобильные деньги / PIX / UPI\n\
wallet-free-current = Текущий тариф (Бесплатный)\n\
wallet-free-switch = Переключиться на бесплатный\n\
wallet-mo-title = Личный синк в месяц ($9/мес экв.)\n\
wallet-mo-desc = Зашифрованная синхронизация ваших офлайн-устройств с вашим веб-профилем.\n\
wallet-mo-active = Активна месячная\n\
wallet-mo-activate = Подключить за $9/мес\n\
wallet-yr-title = Личный синк в год ($90/год экв.)\n\
wallet-yr-desc = 2 месяца бесплатно · полная шифрованная синхронизация устройств.\n\
wallet-yr-active = Активна годовая\n\
wallet-yr-activate = Подключить за $90/год\n\
ledger-th-type = Тип\n\
ledger-th-amount = Сумма\n\
ledger-th-cycle = Цикл\n\
ledger-th-details = Подробности\n\
ledger-th-date = Дата\n\
personas-title = Псевдонимы и персоны\n\
personas-sub = Каждая персона имеет собственный криптографический ключ и аватар под вашей корневой личностью.\n\
persona-default-writer = Писатель\n\
persona-use-btn = Выбрать\n\
persona-edit-btn = Редактировать персону и аватар\n\
persona-display-ph = Отображаемое имя\n\
persona-handle-ph = Псевдоним (@handle)\n\
persona-bio-ph = Биография\n\
persona-save-btn = Сохранить персону\n\
persona-create-heading = Создать новую персону\n\
persona-composer-label = Редактор персоны\n\
persona-display-label = Отображаемое имя персоны\n\
persona-handle-label = Уникальное имя (handle)\n\
persona-bio-label = О персоне\n\
persona-create-btn = Создать персону\n\
langs-quick-title = Быстрое переключение языков\n\
langs-quick-sub = Выберите, какие из { $count } поддерживаемых языков появятся в компактном меню интерфейса и редакторе. Все { $count } остаются доступными в Предпочтениях.\n\
langs-pinned-ui-label = Закреплённые языки интерфейса\n\
langs-pinned-input-label = Закреплённые языки ввода\n\
langs-save-btn = Сохранить списки быстрого выбора\n\
activity-notif-title = Уведомления об активности, соавторстве и продажах\n\
activity-notif-sub = Настройте оповещения о действиях персоны, приглашениях и доходах.\n\
notif-earn-title = Авторские доходы от платного доступа\n\
notif-earn-desc = Уведомлять при оплате вашего произведения читателем.\n\
notif-purch-title = Покупки читателя и квитанции\n\
notif-purch-desc = Квитанции при оплате произведений других авторов.\n\
notif-inv-title = Приглашения в группы и смена ролей\n\
notif-inv-desc = Приглашения и назначение менеджером.\n\
notif-ref-title = Регистрации по приглашениям\n\
notif-ref-desc = Оповещения о новых участниках по вашей ссылке.\n\
notif-collab-title = Заметки соавторов и участников\n\
notif-collab-desc = Правки и ответы в общих произведениях.\n\
notif-fork-title = Упоминания и ответвления\n\
notif-fork-desc = Оповещения при форке ваших блоков с указанием авторства.\n\
activity-notif-save-btn = Сохранить правила уведомлений\n\
profile-toast-persona-created = Персона создана\n\
profile-toast-persona-updated = Персона обновлена\n\
profile-msg-img-size = Размер изображения не должен превышать 2 МБ.\n\
profile-toast-avatar-done = Аватар персоны обработан\n\
profile-toast-group-created = Группа создана\n\
profile-toast-role-updated = Роль участника обновлена\n\
profile-toast-invite-copied = Ссылка-приглашение скопирована\n\
profile-toast-plan-updated = Тариф синхронизации обновлён\n\
profile-toast-langs-saved = Быстрые языки сохранены\n\
profile-toast-notif-saved = Настройки уведомлений о событиях сохранены\n\
cms-all = All\n\
cms-on-hold = On Hold\n\
cms-ready = Ready\n\
cms-accepted = Accepted\n\
cms-proposed = Proposed\n\
cms-search-placeholder = Search ADRs...\n\
cms-sidebar-title = MADR 4.0.0 CMS\n\
cms-records-count-suffix = records\n\
cms-hide = Hide\n\
cms-show-explorer = Show Explorer\n\
cms-read-adr = Read ADR\n\
cms-new-madr = + New MADR 4.0\n\
cms-tooling-proposals = Tooling & Releases\n\
cms-inference-runtimes = Inference Runtimes\n\
cms-owner-tasks = Owner & Ops Tasks\n\
cms-connect-google-docs = Connect Google Docs\n\
cms-backup-drive = Backup Archive to Drive\n\
cms-backup-title = Back up all ExoNovel Docs to Google Drive\n\
cms-backup-dest-default = Destination: ExoNovel Docs/\n\
cms-backup-dest-prefix = Destination: ExoNovel Docs/ on\n\
cms-backup-fmt-gdoc = Google Docs (Editable)\n\
cms-backup-fmt-md = Markdown (.md)\n\
cms-backup-start = Start Backup\n\
cms-drive-synced-suffix = is synced in Google Drive.\n\
cms-open-drive-btn = Open in Google Docs / Drive ↗\n\
cms-select-adr-prompt = Select a record from the left explorer.\n\
cms-words-suffix = words\n\
cms-min-read-suffix = min read\n\
cms-trans-canonical = Canonical (EN)\n\
cms-trans-translated = Translated\n\
cms-trans-fallback-en = English Fallback\n\
cms-save-gdoc-btn = Save to Google Docs\n\
cms-save-md-btn = Save .md to Drive\n\
cms-edit-adr-btn = Edit in MADR CMS\n\
cms-deps-title = Underlying Tooling Dependencies & Blockers\n\
cms-deps-empty = No blocking tooling dependencies attached to this ADR.\n\
cms-deps-installed = installed\n\
cms-deps-latest = latest\n\
cms-deps-req = req\n\
cms-deps-constraint-ph = >=0.4.0\n\
cms-deps-cap-ph = Blocking capability...\n\
cms-deps-satisfied = Satisfied\n\
cms-deps-link-btn = Link Dependency\n\
cms-editor-title-edit = Edit MADR 4.0.0 Record\n\
cms-editor-title-new = Create New MADR 4.0.0 ADR\n\
cms-editor-context-label = MADR Editor\n\
cms-field-title = Title\n\
cms-field-rel-path = Relative Path (e.g. docs/adr/010-short.md)\n\
cms-field-status = Status\n\
cms-field-makers = Decision Makers\n\
cms-field-context = Context and Problem Statement\n\
cms-field-drivers = Decision Drivers\n\
cms-field-outcome = Decision Outcome\n\
cms-field-raw-md = Full Markdown (optional override)\n\
cms-save-adr-btn = Save ADR\n\
cms-status-opt-proposed = proposed\n\
cms-status-opt-on-hold = on-hold (awaiting tooling)\n\
cms-status-opt-ready = ready-to-build\n\
cms-status-opt-accepted = accepted\n\
cms-status-opt-deprecated = deprecated\n\
cms-status-opt-superseded = superseded\n\
cms-status-opt-rejected = rejected\n\
cms-on-this-page = On this page\n\
cms-tooling-catalog-title = Tooling Catalog & Release Scanner\n\
cms-tooling-catalog-sub = Deterministic crates.io version monitoring linked to architectural decision records.\n\
cms-run-scan = Run crates.io Scan\n\
cms-th-tool = Tool\n\
cms-th-installed = Installed\n\
cms-th-latest = Latest\n\
cms-th-purpose = Purpose\n\
cms-add-tool-heading = Track Another Underlying Crate / Tool\n\
cms-add-tool-key-ph = Key (e.g. reqwest)\n\
cms-add-tool-name-ph = Display Name\n\
cms-add-tool-pkg-ph = crates.io package\n\
cms-add-tool-ver-ph = Installed version\n\
cms-add-tool-purpose-ph = Why ExoNovel depends on it\n\
cms-add-tool-btn = Add Tool\n\
cms-ai-providers-title = AI Inference Providers & Active Models\n\
cms-ai-providers-sub = Configured local CLI runtime and verified active provider models available in this environment.\n\
cms-refresh-models = Refresh Live Models\n\
cms-ai-empty = No active inference providers configured in this environment.\n\
cms-model-deprecated = Deprecated\n\
cms-model-cooldown = Cooldown\n\
cms-model-active = Active\n\
cms-maturity-proposals-title = Maturity Proposals\n\
cms-maturity-proposals-sub = Generate upgrade recommendations for tracked dependencies and accept or dismiss proposals.\n\
cms-generate-proposal = Generate Proposal Note\n\
cms-proposals-empty = No proposal notes in this filter yet. Select a tool above and click Generate Proposal Note.\n\
cms-proposal-filter-all = All\n\
cms-proposal-filter-open = Open\n\
cms-proposal-filter-accepted = Accepted\n\
cms-proposal-filter-dismissed = Dismissed\n\
cms-proposal-status-prefix = Status:\n\
cms-proposal-accept = Accept Proposal\n\
cms-proposal-dismiss = Dismiss\n\
cms-proposal-reopen = Reopen\n\
cms-proposal-rationale = Diagnostics / Rationale:\n\
cms-owner-tasks-title = External Owner & Ops Checklist\n\
cms-owner-tasks-sub = Tasks requiring external consoles or production server configuration. Check a box when done to persist completion state in the database.\n\
cms-task-done = Done\n\
cms-task-pending = Pending\n\
cms-msg-redirecting-google = Redirecting to Google consent screen...\n\
cms-msg-saving-gdoc = Saving active ADR to Google Docs...\n\
cms-msg-saving-md = Backing up active ADR as .md to Google Drive...\n\
cms-msg-save-failed = Save failed.\n\
cms-toast-saved-drive = Saved to Google Docs / Drive\n\
cms-msg-backing-up-archive = Backing up full ExoNovel Docs & ADR archive to Google Drive (this may take a moment)...\n\
cms-msg-archive-failed = Archive backup failed.\n\
cms-toast-archive-backed-up = Archive backed up to Google Drive\n\
cms-toast-task-done = Task marked complete\n\
cms-toast-task-reopened = Task reopened\n\
cms-toast-task-failed = Failed to update task\n\
cms-msg-saving-adr = Saving MADR 4.0.0 record...\n\
cms-msg-missing-token = Missing session token.\n\
cms-toast-adr-saved = ADR saved to CMS\n\
cms-toast-dep-linked = Tooling dependency linked to ADR\n\
cms-msg-scanning-crates = Running deterministic crates.io release scan...\n\
cms-toast-scan-done = crates.io release catalog updated\n\
cms-msg-scan-failed = Scan failed.\n\
cms-msg-refreshing-models = Refreshing live /v1/models across configured inference runtimes...\n\
cms-toast-models-refreshed = Live provider models refreshed\n\
cms-msg-generating-proposal = Running active inference proposal analysis...\n\
cms-toast-proposal-generated = Maturity proposal note generated\n\
cms-toast-proposal-updated = Proposal status updated\n\
cms-toast-tool-added = Tool added to Maturity Catalog\n\
cms-toast-copied = Copied text to clipboard\n\
nav-group-account = Аккаунт\n\
nav-group-workspace = Пространство и доставка\n\
nav-group-admin = Администрирование\n\
nav-group-writing = Письмо и совместная работа\n\
nav-group-commerce = Оплата и доступ читателей\n\
nav-group-personalization = Персонализация\n\
split-resize-aria = Изменить ширину боковой панели\n\
groups-context-collab = Контекст соавторства\n\
groups-context-readers = Контекст читателей\n\
groups-context-custom = Пользовательская группа\n\
groups-builtin-badge = Встроенная\n\
groups-auto-readers-hint = Приглашение в соавторы автоматически добавляет участника и в группу читателей.\n\
groups-also-include-label = Также включить в приглашение:\n\
groups-invite-readers-btn = Пригласить в читатели\n\
notif-accept-btn = Принять\n\
notif-accepted-badge = Принято\n\
scratchpad-title-ph = Рабочее название или идея...\n\
scratchpad-body-ph = Пишите свободно здесь — правки синхронизируются в реальном времени через Loro...\n\
scratchpad-collab-chip = Участники\n\
scratchpad-invite-note-ph = Добавьте короткую заметку к приглашению...\n\
scratchpad-send-invite-btn = Пригласить\n\
scratchpad-invite-btn = Пригласить\n\
scratchpad-invite-sent-toast = Приглашение в черновик отправлено\n\
scratchpad-readers-chk = Читатели\n\
scratchpad-collab-chk = Соавторы\n\
scratchpad-collabs-toggle-aria = Переключить панель участников\n\
scratchpad-owner-title = Владелец / Менеджер\n\
scratchpad-invited-title = Приглашён\n\
scratchpad-sync-active-aria = Синхронизация правок\n\
scratchpad-sync-idle-aria = Loro синхронизировано\n\
notif-invite-email-pref-title = Приглашения для соавторов и читателей\n\
notif-invite-email-pref-desc = Отправлять уведомления и письма при приглашении участников.\n\
scratchpad-cancel-btn = Отмена\n\
scratchpad-no-candidates = Пока нет других авторов для приглашения.\n\
scratchpad-status-invited = приглашён\n\
scratchpad-status-active = активен\n\
scratchpad-status-owner = владелец\n\
scratchpad-in-collabs-badge = В соавторах\n\
scratchpad-create-work-btn = Создать произведение\n\
scratchpad-work-created-badge = Произведение\n\
scratchpad-synced-label = Loro синхронизировано\n\
scratchpad-syncing-label = Синхронизация Loro...\n\
scratchpad-editing-suffix = редактирует\n\
scratchpad-switcher-label = Активный черновик\n\
works-shared-empty = Пока не создано ни одного совместного произведения.\n\
works-collab-count-suffix = участников\n\
guides-header-sub = Пошаговые руководства для старшеклассников и студентов, осваивающих совместное письмо в ExoNovel.\n\
guides-group-start = Начало работы\n\
guides-group-chapters = Главы\n\
nav-collapse-sidebar = Свернуть боковую панель\n\
nav-expand-sidebar = Показать боковую панель\n\
status-away = Нет на месте\n\
status-working = Работаю\n\
status-writing = Пишу\n\
status-offline = Офлайн\n\
presence-section-title = Статусы присутствия\n\
presence-show-profile = Показывать мой статус в профиле\n\
presence-current-label = Текущий статус\n\
presence-manage-label = Пользовательский список статусов\n\
presence-add-ph = Добавить статус (напр. Мозговой штурм)...\n\
presence-add-btn = Добавить статус\n\
presence-toast-saved = Статус обновлён\n\
profile-email-label = Эл. почта аккаунта\n\
profile-email-edit = Изменить эл. почту\n\
profile-email-save = Сохранить эл. почту\n\
profile-email-ph = вы@пример.рф\n\
profile-email-toast-saved = Эл. почта обновлена\n\
profile-email-unset = Почта не указана\n\
profile-referred-as = как\n\
profile-copy-did-aria = Копировать did:peer\n\
device-acct-switch-title = Сменить аккаунт на этом устройстве\n\
device-acct-active = В системе\n\
device-acct-forget = Удалить запомненный аккаунт с этого устройства\n\
device-acct-switched = Аккаунт переключён\n\
device-acct-forgotten = Запомненный аккаунт удалён\n\
device-acct-pending-did = Ожидается ключ\n\
scratchpad-create-btn = Создать\n\
scratchpad-members-chip = Участники\n\
scratchpad-in-members-badge = В участниках\n\
persona-current-badge = Текущая\n\
profile-email-save-failed = Не удалось обновить электронную почту.\n\
scratchpad-invite-trigger = Пригласить...\n\
scratchpad-readers-label = Читатели\n\
device-acct-add = Добавить аккаунт\n\
device-acct-switch-failed = Не удалось переключить аккаунт\n\
scratchpad-create-menu-aria = Выберите формат произведения для создания\n\
persona-menu-aria = Активная писательская персона\n\
persona-active-label = Активная персона\n\
persona-manage-btn = Управление персонами...\n\
profile-email-sso-locked = Управляется провайдером входа\n\
live-disconnected-aria = Поток обновлений отключён — переподключение\n\
live-idle-aria = Подключено к потоку обновлений (ожидание)\n\
live-arriving-aria = Поступают живые обновления сообщества\n\
scratchpad-occupancy-aria = Активные соавторы в этом документе\n\
scratchpad-editing-title = редактирует заголовок\n\
scratchpad-editing-body = редактирует текст\n\
scratchpad-joined-notice = присоединился к черновику\n\
scratchpad-left-notice = покинул(а) черновик\n\
scratchpad-tenant-conflict = Аккаунт сменился во время синхронизации; обновите страницу или вернитесь обратно, чтобы повторить.\n\
scratchpad-joined-toast = Вы присоединились к совместному документу\n\
scratchpad-invite-unavailable = Не удалось открыть приглашение к документу.\n\
profile-overview-invites-banner = Входящие оповещения для соавторов и читателей ожидают ответа\n\
profile-overview-invites-btn = Перейти в Группы и приглашения\n\
profile-incoming-title = Входящие оповещения для соавторов и читателей\n\
profile-incoming-sub = Примите приглашение, чтобы писать вместе в реальном времени в документе или читать как Читатель.\n\
profile-incoming-empty = Сейчас нет ожидающих оповещений для соавторов и читателей.\n\
profile-incoming-accept-btn = Принять и открыть\n\
profile-incoming-role-collaborator = Соавтор\n\
profile-incoming-role-reader = Читатель\n\
scratchpad-reading-prefix = Чтение\n\
scratchpad-writing-with-prefix = Соавторство с\n\
scratchpad-readonly-badge = Только чтение\n",
        "uk" => "\
nav-sign-in = Увійти\n\
nav-toggle-menu = Перемкнути меню навігації\n\
nav-privacy = Політика конфіденційності\n\
nav-terms = Умови користування\n\
live-connection-title = Глобальне підключення потоку реального часу\n\
ui-lang-aria = Мова інтерфейсу\n\
input-lang-aria = Мова введення тексту\n\
notifications-aria = Сповіщення\n\
switch-persona = Змінити персону\n\
create-personas-prompt = Створіть персони у своєму профілі\n\
default-persona-label = Основна персона\n\
active-badge = Активна\n\
mark-all-read = Позначити всі прочитаними\n\
mark-read = Позначити прочитаним\n\
no-notifications = Сповіщень поки немає.\n\
refresh-label = Оновити\n\
cancel-label = Скасувати\n\
dismiss-label = Закрити\n\
save-changes-short = Зберегти\n\
confirm-label = Підтвердити\n\
copy-text-label = Копіювати текст\n\
pen-name-label = Псевдонім:\n\
pending-did-label = Очікування did:peer\n\
workspace-desc = На вашому столі все, над чим ви працюєте — від першого навчального оповідання до спільних всесвітів і поезії. Кожен персонаж, хронологія, сцена та нотатка зберігають прив'язку до вашого авторського імені, щоб ви вільно обмінювалися ідеями та завжди володіли своїми текстами.\n\
btn-profile-billing = Профіль, персони та оплата\n\
btn-connected-apps = Підключені додатки та Google Документи\n\
btn-open-cms = Відкрити MADR Docs CMS\n\
workspace-key-label = Ключ робочої області активної персони (did:peer)\n\
choose-image-btn = Обрати фото профілю\n\
persona-choose-avatar-btn = Обрати аватар персони\n\
desk-start-eyebrow = Новий проєкт\n\
desk-start-title = Що ви хочете написати сьогодні?\n\
desk-starter-novel-hint = Готово на полиці: План сюжету · Картки персонажів · Розділ 1 · Хронологія світу.\n\
desk-starter-article-hint = Готово на полиці: Теза · Структура розділів · Нотатки джерел · Чистовик есе.\n\
desk-starter-short-hint = Готово на полиці: Зав'язка · Поворот сюжету · Акцент персонажа · Чернетка сцени.\n\
desk-starter-script-hint = Готово на полиці: Опис сцени · Акторський склад · Поепізодник · Сторінки сценарію.\n\
desk-starter-poetry-hint = Готово на полиці: Чернетка строф · Нотатки ритму · Порядок збірки · Присвята.\n\
desk-blocks-eyebrow = Складові частини історії\n\
desk-blocks-title = Ваша полиця фрагментів сюжету\n\
desk-block-chars-title = Персонажі\n\
desk-block-chars-desc = Ведіть профілі героїв і суперників — запрошуйте персонажа друга у сцену зі збереженням авторства.\n\
desk-block-plots-title = Сюжети\n\
desk-block-plots-desc = Плануйте поворотні моменти й біти розділів, щоб історія рухалася плавно від початку до фіналу.\n\
desk-block-timelines-title = Хронології\n\
desk-block-timelines-desc = Упорядковуйте послідовність подій і передісторій — зручно для детективів, трилогій і навчальних проєктів.\n\
desk-block-themes-title = Теми\n\
desk-block-themes-desc = Закріплюйте головні питання, настрої та мотиви, щоб усі співавтори тримали єдиний курс.\n\
desk-scratchpad-eyebrow = Чернетка\n\
desk-scratchpad-label = Блокнот швидких ідей\n\
desk-scratchpad-title = Занотуйте швидку ідею\n\
desk-note-title-label = Робоча назва або підказка\n\
desk-note-title-ph = напр. Дощ на сходах бібліотеки...\n\
desk-note-body-label = Перші рядки або ескіз сцени\n\
desk-note-body-ph = Напишіть кілька речень, діалог або перемкніть мову письма вище...\n\
desk-note-keep-btn = Закріпити на столі\n\
desk-note-clear-btn = Очистити\n\
desk-note-pinned-msg = Ідею закріплено на вашому столі в цій сесії\n\
guides-eyebrow = Dear World · Посібники\n\
guides-sidebar-title = Перші кроки\n\
guides-sidebar-sub = Покрокові посібники для старшокласників і студентів, які відкривають спільне письмо в ExoNovel.\n\
guides-open-desk-btn = Перейти до столу\n\
guides-signin-btn = Увійдіть, щоб почати писати\n\
guides-loading = Відкриваємо посібник Dear World...\n\
guides-empty = Оберіть розділ посібника ліворуч.\n\
toast-did-copied = did:peer ID скопійовано\n\
toast-switched-persona = Персону змінено\n\
oauth-connected-google = Google Диск і Документи успішно підключені.\n\
theme-system-label = Системна тема\n\
theme-light-label = Світла тема\n\
theme-dark-label = Темна тема\n\
fullscreen-enter-label = Повний екран\n\
fullscreen-exit-label = Вийти з повного екрана\n\
fullscreen-unavailable = Повноекранний режим недоступний у цьому браузері або вікні.\n\
role-admin = Адміністратор\n\
role-moderator = Модератор\n\
role-user = Користувач\n\
status-reader = Читач\n\
status-pending = Очікує\n\
status-suspended = Заблокований\n\
status-restricted = Обмежений\n\
status-manager = Менеджер\n\
status-member = Учасник\n\
landing-eyebrow = ExoNovel · Веб, ПК і мобільні\n\
landing-title-row1 = Спільне творче письмо\n\
landing-title-row2 = Де автори володіють своїми текстами\n\
landing-title-row3 = ...за самою архітектурою!\n\
landing-lead = ExoNovel — платформа спільного творчого письма та локального видавництва для авторів, співавторів і команд. Пишіть романи, есе, оповідання, сценарії та поезію разом, зберігаючи криптографічне авторство рукописів.\n\
landing-cta = Увійти в ExoNovel\n\
landing-cap-aria = Можливості платформи\n\
landing-prev-slide = Попередній слайд\n\
landing-next-slide = Наступний слайд\n\
slide-1-tab = Ваше письмо — ваші права\n\
slide-1-title = Творіть разом, але залишайтеся власником кожної своєї ідеї\n\
slide-1-p1 = ExoNovel — це творчий простір для роботи наодинці або з друзями в реальному часі. Кожен персонаж, сюжет, хронологія, тема та сцена назавжди прив'язані до свого творця разом із коментарями.\n\
slide-1-p2 = Співпраця не забирає права: ви керуєте приватністю, груповим редагуванням і умовами повторного використання з вашим децентралізованим іменем.\n\
slide-2-tab = Один автор — багато персон\n\
slide-2-title = Одна ідентичність, скільки завгодно персон\n\
slide-2-p1 = Різні жанри не потребують окремих облікових записів. Створюйте персони з власним іменем, біографією та аватаром і публікуйте чи спілкуйтеся під обраним псевдонімом.\n\
slide-2-p2 = Миттєво перемикайте персони, зберігаючи проєкти та чати впорядкованими під вашим єдиним криптографічним P2P-ключем.\n\
slide-3-tab = Пишіть усюди\n\
slide-3-title = Онлайн і офлайн на всіх пристроях\n\
slide-3-p1 = Пишіть у браузері або офлайн у безкоштовних додатках для Linux, macOS, Windows, Android та iOS. Співпраця між авторами завжди безкоштовна, а невелика передплата відкриває автоматичну синхронізацію власних пристроїв із веб-профілем.\n\
slide-3-p2 = Починайте сцену зі смартфона в дорозі, завершуйте на ноутбуці й синхронізуйте вручну або автоматично.\n\
slide-4-tab = Підключайте своє\n\
slide-4-title = Інструменти на ваш вибір без обмежень\n\
slide-4-p1 = Ваші рукописи належать вам: обирайте зручний спосіб входу та підключайте хмарні сховища для резервних копій і експорту.\n\
slide-4-p2 = Усе в ExoNovel працює разом без прив'язки до однієї платформи.\n\
landing-modes-title = У вебі, на пристрої та разом\n\
landing-modes-sub = Пишіть безкоштовно в браузері та локальних додатках. Командна синхронізація між авторами безкоштовна, а тариф потрібен лише для особистої синхронізації ваших власних пристроїв.\n\
mode-free-badge = Безкоштовно назавжди\n\
mode-free-title = У вебі та на пристрої\n\
mode-free-desc = Створюйте твори та співпрацюйте в браузері й безкоштовних додатках для Linux, macOS, Windows, Android та iOS.\n\
mode-monthly-badge = Особиста синхронізація\n\
mode-monthly-title = Особиста синхронізація — $9 / міс.\n\
mode-monthly-desc = Наскрізне шифрування чернеток між вашими офлайн-пристроями та веб-профілем ($9/міс в еквіваленті).\n\
mode-annual-badge = Річний план\n\
mode-annual-title = Особиста синхронізація — $90 / рік\n\
mode-annual-desc = Повна автоматична синхронізація власних пристроїв і веб-профілю (два місяці безкоштовно).\n\
landing-formats-title = Оберіть формат і починайте\n\
landing-formats-sub = Роман, студентське есе чи короткий сценарій — чиста структура під ваш задум.\n\
format-novel-title = Романи\n\
format-novel-desc = Розбудовуйте цілі світи, персонажів, сюжетні повороти та розділи в одному місці.\n\
format-article-title = Статті та нон-фікшн\n\
format-article-desc = Перетворюйте нотатки та дослідження на чіткі есе, статті й навчальні праці.\n\
format-short-title = Оповідання\n\
format-short-desc = Відшліфуйте зав'язку, поворот і фінал для короткої прози та збірок.\n\
format-screenplay-title = Сценарії\n\
format-screenplay-desc = Пишіть сцени та діалоги в охайному кіносценарному форматуванні.\n\
format-poetry-title = Поезія\n\
format-poetry-desc = Бережіть ритм, строфи та переноси рядків від одного вірша до збірки.\n\
signin-back-home = ← Назад\n\
signin-title = Вхід до ExoNovel\n\
signin-subtitle = Підтвердьте вхід для отримання ключа did:peer і доступу до робочого столу.\n\
signin-checking-session = Перевірка наявної сесії...\n\
signin-invite-badge = Особисте запрошення\n\
signin-invited-group = запросив(ла) вас приєднатися до групи в ExoNovel:\n\
signin-invited-platform = запросив(ла) вас до ExoNovel.\n\
signin-create-heading = Створити акаунт\n\
signin-continue-heading = Продовжити в ExoNovel\n\
signin-or-email = або електронною поштою\n\
signin-name-label = Ім'я\n\
signin-email-label = Ел. пошта\n\
signin-password-label = Пароль\n\
signin-authenticating = Виконується вхід...\n\
signin-create-btn = Створити акаунт\n\
signin-submit-btn = Увійти\n\
signin-have-account = Вже є акаунт? Увійти\n\
signin-need-account = Потрібен акаунт? Створити\n\
signin-auth-failed = Помилка автентифікації.\n\
footer-brand-prefix = ExoNovel від\n\
privacy-page-title = Політика конфіденційності — ExoNovel\n\
privacy-effective = Дата набуття чинності та останнього оновлення: 24 листопада 2026 р.\n\
privacy-heading = Політика конфіденційності ExoNovel\n\
privacy-intro = ExoNovel (https://exonovel.exosystems.net) — платформа спільного творчого письма від Exosystems (https://exosystems.net).\n\
privacy-s1-title = 1. Яку інформацію ми збираємо\n\
privacy-s1-intro = Ми збираємо лише відомості, потрібні для входу, спільної роботи й увімкнених вами інтеграцій:\n\
privacy-s1-google-label = Дані входу Google (openid, email, profile): \n\
privacy-s1-google-body = Підтверджена пошта, ім'я, фото профілю та мова.\n\
privacy-s1-drive-label = Необов'язковий доступ до Google Диска: \n\
privacy-s1-drive-body = Надається лише за вашим рішенням для резервних копій Markdown і Google Документів.\n\
privacy-s1-profile-label = Профіль автора: \n\
privacy-s1-profile-body = Ім'я, псевдонім, біографія, сайт, часовий пояс, мови, варіанти аватара та ключ did:peer.\n\
privacy-s1-works-label = Рукописи та співпраця: \n\
privacy-s1-works-body = Твори, нотатки світу, персони, групи та запрошення.\n\
privacy-s1-sec-label = Безпека та діагностика: \n\
privacy-s1-sec-body = Журнали входів, IP та технічна діагностика захисту від зловживань.\n\
privacy-s2-title = 2. Cookies і сховище браузера\n\
privacy-s2-body = ExoNovel використовує лише необхідні HttpOnly cookie сесії без рекламних трекерів.\n\
privacy-s3-title = 3. Як ми використовуємо дані\n\
privacy-s3-li1 = Перевірка сесії та ключа did:peer.\n\
privacy-s3-li2 = Відображення персони, аватара та напрямку інтерфейсу (включно з RTL).\n\
privacy-s3-li3 = Робота спільних груп і авторської атрибуції.\n\
privacy-s3-li4 = Користувацький експорт і бекапи у Google Диск.\n\
privacy-s3-li5 = Надсилання сервісних листів з notes@exosystems.net, noreply@exosystems.net або support@exosystems.net.\n\
privacy-s3-li6 = Захист від шахрайства та зловживань.\n\
privacy-s4-title = 4. Політика даних Google API (Limited Use)\n\
privacy-s4-intro = Робота з даними Google API дотримується вимог Google API Services User Data Policy, включно з Limited Use.\n\
privacy-s4-li1-label = Без реклами та перепродажу: \n\
privacy-s4-li1-body = Ми ніколи не продаємо ваші дані чи тексти.\n\
privacy-s4-li2-label = Без навчання загальних моделей ШІ: \n\
privacy-s4-li2-body = Приватні рукописи та файли Диска не використовуються для навчання ШІ.\n\
privacy-s4-li3-label = Заборона AI NCII: \n\
privacy-s4-li3-body = Платформа текстова і суворо забороняє неконсенсуальні матеріали.\n\
privacy-s4-li4-label = Обмежений доступ персоналу: \n\
privacy-s4-li4-body = Доступ не надається без вашої згоди чи вимог безпеки й закону.\n\
privacy-s5-title = 5. Зберігання та криптографічний захист\n\
privacy-s5-body = Трафік захищено HTTPS/TLS; P2P-синхронізація Willow та iroh шифрується на пристрої.\n\
privacy-s6-title = 6. Відкликання доступу та видалення даних\n\
privacy-s6-li1-label = Відключення Google Диска: \n\
privacy-s6-li1-body = У Вподобаннях -> Підключені додатки або на https://myaccount.google.com/permissions.\n\
privacy-s6-li2-label = Експорт і видалення: \n\
privacy-s6-li2-body = Зверніться на support@exosystems.net або exonomyapp@gmail.com.\n\
privacy-s7-title = 7. Термін зберігання та вікові вимоги\n\
privacy-s7-body = Дані зберігаються під час активності акаунта; сервіс призначений для користувачів від 13 років (або 16 за місцевим законодавством).\n\
privacy-s8-title = 8. Контакти\n\
privacy-s8-body = Звертайтеся на support@exosystems.net або exonomyapp@gmail.com.\n\
terms-page-title = Умови користування — ExoNovel\n\
terms-effective = Дата набуття чинності та останнього оновлення: 24 листопада 2026 р.\n\
terms-heading = Умови користування ExoNovel\n\
terms-intro = Користуючись ExoNovel (https://exonovel.exosystems.net), ви приймаєте ці Умови та Політику конфіденційності (/privacy).\n\
terms-s1-title = 1. Право власності на твори\n\
terms-s1-body = Усі авторські права на рукописи, персонажів, нотатки та сценарії залишаються за вами.\n\
terms-s2-title = 2. Акаунти, ключі та правила\n\
terms-s2-body = Ви відповідаєте за збереження облікових даних і ключів did:peer.\n\
terms-s3-title = 3. Заборонений контент\n\
terms-s3-intro = ExoNovel суворо дотримується правил Google APIs:\n\
terms-s3-li1-label = Заборона AI NCII: \n\
terms-s3-li1-body = Неконсенсуальний інтимний контент і діпфейки суворо заборонені.\n\
terms-s3-li2-label = Незаконні матеріали: \n\
terms-s3-li2-body = CSAM, цькування та порушення авторських прав ведуть до блокування.\n\
terms-s4-title = 4. Зовнішні сервіси\n\
terms-s4-body = Інтеграції на кшталт Google Диска активуються лише за вашою згодою.\n\
terms-s5-title = 5. Доступність і контакти\n\
terms-s5-body = Підтримка: support@exosystems.net та exonomyapp@gmail.com.\n\
preferences-subtitle = Налаштування акаунта, мов, синхронізації та каналів сповіщень (покупки, пейволи та плани — у Профілі).\n\
preferences-nav-aria = Розділи вподобань\n\
sec-account = Акаунт і суверенна ідентичність\n\
sec-connected-apps = Підключені додатки та Google Документи\n\
sec-appearance-langs = Мови ({ $count })\n\
sec-sync-storage = Веб, пристрої та командна синхронізація\n\
sec-notifications = Канали сповіщень\n\
sec-admin-allowlist = Доступ до Документів та акаунти\n\
account-title = Акаунт і суверенна ідентичність\n\
save-account-btn = Зберегти налаштування акаунта\n\
upload-avatar-label = Завантажити фото профілю (WebP 64px / 256px / 1024px)\n\
root-identity-label = Коренева ідентичність (did:peer)\n\
display-name-label = Відображуване ім'я\n\
pen-name-field-label = Псевдонім за замовчуванням\n\
website-label = Веб-сайт\n\
location-label = Розташування та часовий пояс\n\
preferred-format-label = Бажаний формат письма\n\
timezone-label = Часовий пояс\n\
author-bio-label = Про автора\n\
format-opt-novel = Романи\n\
format-opt-article = Статті та нон-фікшн\n\
format-opt-short = Оповідання\n\
format-opt-screenplay = Сценарії\n\
format-opt-poetry = Поезія\n\
appearance-title = Двомовна архітектура ({ $count } мов)\n\
appearance-desc = Мова інтерфейсу керує меню, навігацією та напрямком макета (автоматичне RTL для арабської, івриту та перської). Мова письма керує редакторами окремо.\n\
offline-packs-title = Децентралізовані офлайн-пакети мов\n\
offline-packs-desc = Клієнти ExoNovel завантажують мовні пакети з публічного простору імен Willow:\n\
save-theme-lang-btn = Зберегти мовні вподобання\n\
sync-title = Письмо у вебі, на пристрої та спільна синхронізація\n\
sync-sub = Користуйтеся ExoNovel безкоштовно в браузері та офлайн на пристроях. Командна синхронізація між авторами безкоштовна всюди.\n\
sync-m1-title = У браузері (Безкоштовно)\n\
sync-m1-desc = Хмарний простір у будь-якому браузері зі спільною роботою в реальному часі.\n\
sync-m2-title = На пристрої (Безкоштовно)\n\
sync-m2-desc = Локальне зберігання offline-first на Windows, macOS, Linux, Android та iOS.\n\
sync-m3-title = Синхронізація власних пристроїв ($9/міс · $90/рік)\n\
sync-m3-desc = Наскрізно зашифрована синхронізація чернеток між вашими пристроями та веб-профілем.\n\
sync-collab-title = Співпраця з іншими авторами безкоштовна скрізь\n\
sync-collab-desc = Синхронізація між співавторами працює автоматично й безкоштовно. Оплата стосується лише синхронізації власних пристроїв із вашим веб-профілем.\n\
sync-zk-title = Криптографічна приватність Zero-Knowledge\n\
sync-zk-desc = Усі синхронізовані чернетки шифруються відправником на пристрої.\n\
sync-manage-in-profile = Тарифи синхронізації у Профілі →\n\
notif-channels-title = Багатоплатформні канали доставки\n\
notif-email-prefix = Служба листів (notes@exosystems.net)\n\
notif-email-active = · Доставка листів активна\n\
notif-email-unset = · Поштові дані не налаштовано\n\
notif-send-test = Надіслати тестове сповіщення та лист\n\
notif-in-app-title = Стрічка в додатку та дзвіночок\n\
notif-in-app-desc = Миттєва доставка через потік реального часу.\n\
notif-web-push-title = Браузерні сповіщення\n\
notif-web-push-desc = Системні сповіщення через API браузера.\n\
notif-native-push-title = Нативні Push-пристрої (UnifiedPush, FCM, APNs, WNS, Linux)\n\
notif-email-title = Електронні листи (Нотатки від ExoNovel)\n\
notif-digest-label = Частота поштового дайджесту\n\
notif-digest-instant = Миттєві листи\n\
notif-digest-daily = Щоденний дайджест\n\
notif-digest-off = Пошту вимкнено\n\
notif-security-title = Сповіщення безпеки та входу\n\
notif-security-desc = Повідомляти про вхід із нового пристрою.\n\
notif-maturity-title = Сповіщення сканера версій\n\
notif-maturity-desc = Повідомляти про нові релізи відстежуваних залежностей.\n\
notif-save-btn = Зберегти налаштування каналів\n\
devices-title = Зареєстровані Push-пристрої (AOTA)\n\
devices-sub = Підтримуються UnifiedPush, FCM, APNs, WNS та Web Push.\n\
device-platform-label = Платформа\n\
device-transport-label = Транспорт Push\n\
device-label-field = Назва пристрою\n\
device-token-label = URL точки або токен пристрою\n\
device-token-ph = https://push.example.org/... або токен FCM/APNs\n\
device-register-btn = Зареєструвати пристрій\n\
device-th-label = Назва\n\
device-th-platform = Платформа\n\
device-th-transport = Транспорт\n\
device-th-last-seen = Востаннє\n\
device-plat-android = Android\n\
device-plat-ios = iOS\n\
device-plat-linux = Linux\n\
device-plat-macos = macOS\n\
device-plat-windows = Windows\n\
device-plat-web = Веб-браузер\n\
device-tr-unifiedpush = UnifiedPush (відкритий стандарт)\n\
device-tr-fcm = FCM (Firebase Cloud Messaging)\n\
device-tr-apns = APNs (Apple Push Notification service)\n\
device-tr-wns = WNS (Windows Push Notification Services)\n\
device-tr-webpush = Web Push (VAPID)\n\
admin-allowlist-title = Список доступу до документації\n\
admin-allowlist-sub = Керує доступом до MADR 4.0.0 CMS. Натисніть на did:peer нижче, щоб підставити.\n\
admin-grant-ph = did:peer:4z... або ел. пошта\n\
admin-note-ph = Примітка\n\
admin-save-access-btn = Зберегти доступ\n\
admin-th-user = Користувач\n\
admin-th-email = Ел. пошта\n\
admin-th-status = Статус\n\
admin-th-actions = Дії\n\
admin-remove-btn = Видалити\n\
admin-owner-badge = Власник\n\
admin-accounts-title = Зареєстровані акаунти та ролі\n\
admin-th-role = Роль\n\
admin-th-did-populate = did:peer (натисніть для підстановки)\n\
admin-th-provider = Провайдер\n\
admin-display-name-ph = Відображуване ім'я\n\
admin-pen-name-ph = Псевдонім\n\
admin-save-account-btn = Зберегти зміни акаунта\n\
preferences-msg-avatar-size = Розмір файлу аватара не має перевищувати 2 МБ.\n\
preferences-msg-avatar-processing = Обробка варіантів аватара...\n\
preferences-msg-avatar-saved = Аватар збережено.\n\
preferences-msg-saved = Вподобання збережено.\n\
preferences-toast-saved = Вподобання збережено\n\
preferences-toast-notif-saved = Канали сповіщень оновлено\n\
preferences-toast-device-reg = Пристрій зареєстровано\n\
preferences-toast-test-sent = Тестове сповіщення та лист надіслано\n\
preferences-msg-allowlist-updated = Список доступу оновлено.\n\
preferences-toast-tier-updated = Рівень доступу оновлено\n\
preferences-toast-entry-removed = Запис видалено\n\
preferences-msg-account-updated = Акаунт оновлено.\n\
preferences-toast-perm = Дозвіл сповіщень браузера:\n\
connected-apps-title = Підключені додатки та Google Документи\n\
connected-apps-desc = Первинний вхід використовує лише базові дані (openid, email, profile). Підключіть Google Диск і Документи тут для резервних копій рукописів та ADR.\n\
google-drive-docs-title = Google Диск і Google Документи\n\
connect-google-btn = Підключити Google Диск і Документи\n\
reconnect-google-btn = Перепідключити Google\n\
disconnect-revoke-btn = Відключити та відкликати\n\
status-connected = Підключено\n\
status-not-connected = Не підключено\n\
status-revoked = Відкликано\n\
conn-primary-signin-title = Основні способи входу (лише ідентифікація)\n\
conn-loading-accounts = Завантаження прив'язаних акаунтів...\n\
conn-session-auth = Автентифіковано активною сесією.\n\
conn-signin-linked = Вхід прив'язано\n\
conn-scopes-prefix = Дозволи:\n\
conn-auth-acct-fallback = Авторизований акаунт Google\n\
conn-drive-optional-desc = Необов'язковий доступ до файлів (drive.file) для створення Google Документів та копій .md.\n\
conn-revoke-confirm-msg = Відкликати токени Google Диска і Документів? Основний вхід в ExoNovel збережеться.\n\
conn-revoke-confirm-btn = Підтвердити відкликання\n\
conn-redirect-configured = OAuth Redirect URI (налаштовано у провайдера)\n\
conn-redirect-missing = Потрібні серверні ключі Google OAuth\n\
conn-copy-uri-btn = Копіювати URI\n\
conn-toast-uri-copied = Redirect URI скопійовано\n\
drive-ws-title = Простір Google Документів і Диска\n\
drive-ws-sub = Створюйте редаговані Google Документи з Markdown, переглядайте теки та керуйте Кошиком.\n\
drive-new-doc-btn = + Новий Google Документ\n\
drive-new-folder-btn = + Нова тека\n\
drive-viewing-trash = Перегляд Кошика\n\
drive-trash-btn = Кошик\n\
drive-refresh-files = Оновити файли\n\
drive-ready-suffix = готовий у Google Документах.\n\
drive-open-gdocs = Відкрити в Google Документах ↗\n\
drive-new-folder-ph = Назва нової теки...\n\
drive-create-folder-btn = Створити теку\n\
drive-doc-title-label = Назва документа\n\
drive-doc-title-ph = Розділ 1 — План\n\
drive-target-fmt-label = Цільовий формат\n\
drive-fmt-gdoc = Google Документ (редагований)\n\
drive-fmt-md = Markdown (.md)\n\
drive-md-content-label = Вміст Markdown\n\
drive-md-content-ph = # Назва — Напишіть сцену або нотатки...\n\
drive-save-btn = Зберегти в Google Документи / Диск\n\
drive-my-drive-root = Мій Диск\n\
drive-search-ph = Пошук на Диску...\n\
drive-search-btn = Шукати\n\
drive-loading-files = Завантаження файлів із Google Диска...\n\
drive-th-name = Назва\n\
drive-th-type = Тип\n\
drive-th-modified = Змінено\n\
drive-th-actions = Дії\n\
drive-mime-folder = Тека\n\
drive-mime-gdoc = Google Документ\n\
drive-mime-gsheet = Google Таблиця\n\
drive-mime-gslides = Google Презентація\n\
drive-mime-md = Markdown (.md)\n\
drive-mime-txt = Текст\n\
drive-mime-file = Файл\n\
drive-save-inline = Зберегти\n\
drive-open-doc-btn = Відкрити ↗\n\
drive-open-btn = Відкрити ↗\n\
drive-preview-btn = Попередній перегляд\n\
drive-rename-btn = Перейменувати\n\
drive-restore-btn = Відновити\n\
drive-delete-forever-btn = Видалити назавжди\n\
drive-trash-item-btn = У кошик\n\
drive-confirm-perm-delete = Підтвердити остаточне видалення?\n\
drive-empty-files = Файлів поки немає. Натисніть «+ Новий Google Документ».\n\
drive-close-preview = Закрити перегляд\n\
drive-toast-doc-copied = Вміст документа скопійовано\n\
conn-msg-list-err = Не вдалося отримати перелік файлів Google Диска.\n\
conn-msg-load-err = Не вдалося завантажити підключені додатки.\n\
conn-msg-revoking = Відключення та відкликання токенів Google...\n\
conn-msg-revoked = Google Диск і Документи відключені.\n\
conn-toast-revoked = Доступ Google Диска відкликано\n\
conn-msg-revoke-err = Помилка відкликання токенів Google.\n\
conn-msg-creating-folder = Створення теки...\n\
conn-toast-folder-created = Теку створено на Google Диску\n\
conn-msg-folder-err = Не вдалося створити теку.\n\
conn-msg-doc-required = Введіть назву та текст Markdown.\n\
conn-msg-converting-gdoc = Перетворення Markdown у Google Документ...\n\
conn-msg-uploading-md = Завантаження файлу Markdown на Google Диск...\n\
conn-toast-doc-saved = Документ збережено в Google Документи / Диск\n\
conn-msg-preview-err = Помилка перегляду.\n\
conn-toast-item-updated = Елемент Диска оновлено\n\
conn-msg-action-err = Дія не вдалася.\n\
tab-overview = Огляд\n\
tab-works = Твори\n\
tab-groups = Групи та запрошення\n\
tab-wallet = Гаманець\n\
tab-paywalls = Платний доступ\n\
tab-plans = Тарифи\n\
tab-personas = Персони\n\
tab-langs-alerts = Мови та сповіщення\n\
profile-tabs-aria = Розділи профілю\n\
profile-overview-title = Огляд публічної авторської особистості\n\
profile-overview-desc = Ваша коренева суверенна ідентичність об'єднує твори, персони, запрошення, авторські виплати та покупки читачів.\n\
active-persona-label = Активна персона\n\
profile-sync-plan-label = Особистий план синхронізації:\n\
personas-label = Персони\n\
groups-label = Групи\n\
referrals-label = Реферали\n\
profile-referred-by = До ExoNovel за запрошенням:\n\
profile-personas-unit = робочих ключів\n\
profile-groups-unit = спільних груп\n\
profile-referrals-unit = долучених авторів\n\
works-title = Створені та форкнуті твори\n\
works-desc = Кожен рукопис зберігає спільні редагування Loro CRDT та права Willow Meadowcap для активної персони.\n\
works-novels-title = Романи та серії\n\
works-novels-desc = Розділи та сцени з вільним або платним доступом для читачів.\n\
works-scripts-title = Сценарії та поезія\n\
works-scripts-desc = Багатомовний редактор ({ $count } мов + RTL) із живими курсорами співавторів.\n\
groups-title = Групи та менеджери\n\
groups-composer-label = Створення групи\n\
groups-name-label = Назва групи\n\
groups-name-ph = напр. Редактори антології\n\
groups-desc-label = Опис\n\
groups-desc-ph = Над чим працює ця група\n\
groups-create-btn = Створити групу\n\
groups-invite-btn = Запросити до групи\n\
groups-set-member-btn = Зробити учасником\n\
groups-assign-mgr-btn = Призначити менеджером\n\
invites-title = Запрошення та реферали\n\
invites-sub = Запрошуйте авторів і відстежуйте приєднання.\n\
invites-create-btn = Створити посилання-запрошення\n\
invites-th-scope = Область запрошення\n\
invites-th-link = Посилання\n\
invites-th-uses = Використань\n\
invites-th-created = Створено\n\
invites-scope-general = Загальне запрошення до ExoNovel\n\
wallet-tab-title = Підключені гаманці та способи оплати\n\
wallet-tab-sub = Обирайте спосіб отримання виплат від читачів і оплати синхронізації пристроїв.\n\
wallet-selected-rail-title = Активний спосіб розрахунку\n\
wallet-selected-rail-desc = Використовується для особистої синхронізації та авторських виплат.\n\
wallet-card-desc = Банківські картки, Apple Pay, Google Pay і місцеві валюти.\n\
wallet-solana-desc = Миттєві авторські виплати та розблокування в USDC.\n\
wallet-btc-desc = Недорогі рахунки Lightning для мікроплатежів і підписок.\n\
ledger-wallet-title = Транзакції та квитанції гаманця\n\
ledger-wallet-sub = Повний запис авторських доходів, покупок читачів і оплат синхронізації.\n\
paywalls-title = Авторський платний доступ\n\
paywalls-sub = Визначайте безкоштовні та платні розділи з автоматичним розподілом часток між співавторами.\n\
paywalls-free-tier-title = Безкоштовні публічні розділи\n\
paywalls-free-tier-desc = Залишайте вступні розділи або цілі книги відкритими для всіх читачів.\n\
paywalls-unlock-title = Платний доступ до творів і розділів\n\
paywalls-unlock-desc = Встановлюйте ціни у зручній валюті через картки та криптогаманці.\n\
paywalls-splits-title = Розподіл часток між співавторами\n\
paywalls-splits-desc = Надходження у групі прозоро розподіляються між авторами.\n\
paywalls-ledger-title = Історія платного доступу та покупок\n\
paywalls-ledger-sub = Придбані вами твори та оплачені відкриття ваших творів.\n\
paywalls-empty = Подій платного доступу ще немає.\n\
plans-title = Доступ до письма та тарифи синхронізації пристроїв\n\
plans-sub = Письмо у браузері й на пристрої безкоштовне, а співпраця між авторами завжди безкоштовна. Платний план потрібен лише для синхронізації ваших офлайн-пристроїв із вашим веб-профілем.\n\
plans-payment-rail-note = Обраний спосіб оплати\n\
plans-change-wallet-btn = Налаштувати в Гаманці →\n\
plans-free-title = Веб, пристрій і співпраця (Безкоштовно)\n\
plans-free-desc = Безкоштовне письмо у вебі, на пристрої та спільна синхронізація в команді.\n\
wallet-peer-prefix = Отримувач сервісу ExoNovel:\n\
wallet-currency-label = Місцева валюта\n\
wallet-rail-label = Спосіб оплати за замовчуванням (AOTA)\n\
wallet-cur-usd = USD ($9/міс · $90/рік)\n\
wallet-cur-eur = EUR (€9/міс · €90/рік)\n\
wallet-cur-gbp = GBP (£7/міс · £70/рік)\n\
wallet-cur-pln = PLN (36 zł/міс · 360 zł/рік)\n\
wallet-cur-ngn = NGN (₦13,500/міс · ₦135,000/рік)\n\
wallet-cur-kes = KES (KSh 1,200/міс · KSh 12,000/рік)\n\
wallet-cur-inr = INR (₹750/міс · ₹7,500/рік)\n\
wallet-cur-brl = BRL (R$45/міс · R$450/рік)\n\
wallet-rail-card = Картка / локальний платіжний шлюз\n\
wallet-rail-solana = Solana Pay / USDC\n\
wallet-rail-btc = Bitcoin Lightning (L402)\n\
wallet-rail-eth = Base / Arbitrum / Ethereum\n\
wallet-rail-mobile = Мобільні гроші / PIX / UPI\n\
wallet-free-current = Поточний тариф (Безкоштовний)\n\
wallet-free-switch = Перейти на безкоштовний\n\
wallet-mo-title = Особистий синк щомісяця ($9/міс екв.)\n\
wallet-mo-desc = Зашифрована синхронізація ваших офлайн-чернеток із веб-профілем.\n\
wallet-mo-active = Активний місячний\n\
wallet-mo-activate = Підключити за $9/міс\n\
wallet-yr-title = Особистий синк щороку ($90/рік екв.)\n\
wallet-yr-desc = 2 місяці безкоштовно · повна зашифрована синхронізація власних пристроїв.\n\
wallet-yr-active = Активний річний\n\
wallet-yr-activate = Підключити за $90/рік\n\
ledger-th-type = Тип\n\
ledger-th-amount = Сума\n\
ledger-th-cycle = Період\n\
ledger-th-details = Деталі\n\
ledger-th-date = Дата\n\
personas-title = Псевдоніми та персони\n\
personas-sub = Кожна персона має власний криптографічний ключ і аватар у межах вашої кореневої ідентичності.\n\
persona-default-writer = Письменник\n\
persona-use-btn = Обрати\n\
persona-edit-btn = Редагувати персону та аватар\n\
persona-display-ph = Відображуване ім'я\n\
persona-handle-ph = Псевдонім (@handle)\n\
persona-bio-ph = Біографія\n\
persona-save-btn = Зберегти персону\n\
persona-create-heading = Створити нову персону\n\
persona-composer-label = Редактор персони\n\
persona-display-label = Відображуване ім'я персони\n\
persona-handle-label = Унікальне ім'я (handle)\n\
persona-bio-label = Про персону\n\
persona-create-btn = Створити персону\n\
langs-quick-title = Персональні мови швидкого вибору\n\
langs-quick-sub = Оберіть, які з { $count } підтримуваних мов відображатимуться у компактному перемикачі панелі та редакторі. Усі { $count } доступні у Вподобаннях.\n\
langs-pinned-ui-label = Закріплені мови інтерфейсу\n\
langs-pinned-input-label = Закріплені мови введення\n\
langs-save-btn = Зберегти списки швидкого вибору\n\
activity-notif-title = Сповіщення про активність, співпрацю та продажі\n\
activity-notif-sub = Налаштуйте сповіщення про дії персон, запрошення й надходження.\n\
notif-earn-title = Авторські доходи з платного доступу\n\
notif-earn-desc = Повідомляти, коли читач оплачує ваш твір.\n\
notif-purch-title = Покупки читача та чеки\n\
notif-purch-desc = Квитанції за придбані вами твори інших авторів.\n\
notif-inv-title = Запрошення в групи та зміна ролей\n\
notif-inv-desc = Запрошення та призначення менеджером.\n\
notif-ref-title = Реєстрації за запрошенням\n\
notif-ref-desc = Сповіщення, коли автор долучається за вашим посиланням.\n\
notif-collab-title = Нотатки співавторів і учасників\n\
notif-collab-desc = Правки та відповіді у спільних творах.\n\
notif-fork-title = Згадки та розгалуження\n\
notif-fork-desc = Сповіщення при форку ваших блоків зі збереженням авторства.\n\
activity-notif-save-btn = Зберегти правила сповіщень\n\
profile-toast-persona-created = Персону створено\n\
profile-toast-persona-updated = Персону оновлено\n\
profile-msg-img-size = Зображення не може перевищувати 2 МБ.\n\
profile-toast-avatar-done = Аватар персони оброблено\n\
profile-toast-group-created = Групу створено\n\
profile-toast-role-updated = Роль учасника оновлено\n\
profile-toast-invite-copied = Посилання-запрошення скопійовано\n\
profile-toast-plan-updated = Тариф синхронізації оновлено\n\
profile-toast-langs-saved = Швидкі мови збережено\n\
profile-toast-notif-saved = Налаштування сповіщень про активність збережено\n\
cms-all = All\n\
cms-on-hold = On Hold\n\
cms-ready = Ready\n\
cms-accepted = Accepted\n\
cms-proposed = Proposed\n\
cms-search-placeholder = Search ADRs...\n\
cms-sidebar-title = MADR 4.0.0 CMS\n\
cms-records-count-suffix = records\n\
cms-hide = Hide\n\
cms-show-explorer = Show Explorer\n\
cms-read-adr = Read ADR\n\
cms-new-madr = + New MADR 4.0\n\
cms-tooling-proposals = Tooling & Releases\n\
cms-inference-runtimes = Inference Runtimes\n\
cms-owner-tasks = Owner & Ops Tasks\n\
cms-connect-google-docs = Connect Google Docs\n\
cms-backup-drive = Backup Archive to Drive\n\
cms-backup-title = Back up all ExoNovel Docs to Google Drive\n\
cms-backup-dest-default = Destination: ExoNovel Docs/\n\
cms-backup-dest-prefix = Destination: ExoNovel Docs/ on\n\
cms-backup-fmt-gdoc = Google Docs (Editable)\n\
cms-backup-fmt-md = Markdown (.md)\n\
cms-backup-start = Start Backup\n\
cms-drive-synced-suffix = is synced in Google Drive.\n\
cms-open-drive-btn = Open in Google Docs / Drive ↗\n\
cms-select-adr-prompt = Select a record from the left explorer.\n\
cms-words-suffix = words\n\
cms-min-read-suffix = min read\n\
cms-trans-canonical = Canonical (EN)\n\
cms-trans-translated = Translated\n\
cms-trans-fallback-en = English Fallback\n\
cms-save-gdoc-btn = Save to Google Docs\n\
cms-save-md-btn = Save .md to Drive\n\
cms-edit-adr-btn = Edit in MADR CMS\n\
cms-deps-title = Underlying Tooling Dependencies & Blockers\n\
cms-deps-empty = No blocking tooling dependencies attached to this ADR.\n\
cms-deps-installed = installed\n\
cms-deps-latest = latest\n\
cms-deps-req = req\n\
cms-deps-constraint-ph = >=0.4.0\n\
cms-deps-cap-ph = Blocking capability...\n\
cms-deps-satisfied = Satisfied\n\
cms-deps-link-btn = Link Dependency\n\
cms-editor-title-edit = Edit MADR 4.0.0 Record\n\
cms-editor-title-new = Create New MADR 4.0.0 ADR\n\
cms-editor-context-label = MADR Editor\n\
cms-field-title = Title\n\
cms-field-rel-path = Relative Path (e.g. docs/adr/010-short.md)\n\
cms-field-status = Status\n\
cms-field-makers = Decision Makers\n\
cms-field-context = Context and Problem Statement\n\
cms-field-drivers = Decision Drivers\n\
cms-field-outcome = Decision Outcome\n\
cms-field-raw-md = Full Markdown (optional override)\n\
cms-save-adr-btn = Save ADR\n\
cms-status-opt-proposed = proposed\n\
cms-status-opt-on-hold = on-hold (awaiting tooling)\n\
cms-status-opt-ready = ready-to-build\n\
cms-status-opt-accepted = accepted\n\
cms-status-opt-deprecated = deprecated\n\
cms-status-opt-superseded = superseded\n\
cms-status-opt-rejected = rejected\n\
cms-on-this-page = On this page\n\
cms-tooling-catalog-title = Tooling Catalog & Release Scanner\n\
cms-tooling-catalog-sub = Deterministic crates.io version monitoring linked to architectural decision records.\n\
cms-run-scan = Run crates.io Scan\n\
cms-th-tool = Tool\n\
cms-th-installed = Installed\n\
cms-th-latest = Latest\n\
cms-th-purpose = Purpose\n\
cms-add-tool-heading = Track Another Underlying Crate / Tool\n\
cms-add-tool-key-ph = Key (e.g. reqwest)\n\
cms-add-tool-name-ph = Display Name\n\
cms-add-tool-pkg-ph = crates.io package\n\
cms-add-tool-ver-ph = Installed version\n\
cms-add-tool-purpose-ph = Why ExoNovel depends on it\n\
cms-add-tool-btn = Add Tool\n\
cms-ai-providers-title = AI Inference Providers & Active Models\n\
cms-ai-providers-sub = Configured local CLI runtime and verified active provider models available in this environment.\n\
cms-refresh-models = Refresh Live Models\n\
cms-ai-empty = No active inference providers configured in this environment.\n\
cms-model-deprecated = Deprecated\n\
cms-model-cooldown = Cooldown\n\
cms-model-active = Active\n\
cms-maturity-proposals-title = Maturity Proposals\n\
cms-maturity-proposals-sub = Generate upgrade recommendations for tracked dependencies and accept or dismiss proposals.\n\
cms-generate-proposal = Generate Proposal Note\n\
cms-proposals-empty = No proposal notes in this filter yet. Select a tool above and click Generate Proposal Note.\n\
cms-proposal-filter-all = All\n\
cms-proposal-filter-open = Open\n\
cms-proposal-filter-accepted = Accepted\n\
cms-proposal-filter-dismissed = Dismissed\n\
cms-proposal-status-prefix = Status:\n\
cms-proposal-accept = Accept Proposal\n\
cms-proposal-dismiss = Dismiss\n\
cms-proposal-reopen = Reopen\n\
cms-proposal-rationale = Diagnostics / Rationale:\n\
cms-owner-tasks-title = External Owner & Ops Checklist\n\
cms-owner-tasks-sub = Tasks requiring external consoles or production server configuration. Check a box when done to persist completion state in the database.\n\
cms-task-done = Done\n\
cms-task-pending = Pending\n\
cms-msg-redirecting-google = Redirecting to Google consent screen...\n\
cms-msg-saving-gdoc = Saving active ADR to Google Docs...\n\
cms-msg-saving-md = Backing up active ADR as .md to Google Drive...\n\
cms-msg-save-failed = Save failed.\n\
cms-toast-saved-drive = Saved to Google Docs / Drive\n\
cms-msg-backing-up-archive = Backing up full ExoNovel Docs & ADR archive to Google Drive (this may take a moment)...\n\
cms-msg-archive-failed = Archive backup failed.\n\
cms-toast-archive-backed-up = Archive backed up to Google Drive\n\
cms-toast-task-done = Task marked complete\n\
cms-toast-task-reopened = Task reopened\n\
cms-toast-task-failed = Failed to update task\n\
cms-msg-saving-adr = Saving MADR 4.0.0 record...\n\
cms-msg-missing-token = Missing session token.\n\
cms-toast-adr-saved = ADR saved to CMS\n\
cms-toast-dep-linked = Tooling dependency linked to ADR\n\
cms-msg-scanning-crates = Running deterministic crates.io release scan...\n\
cms-toast-scan-done = crates.io release catalog updated\n\
cms-msg-scan-failed = Scan failed.\n\
cms-msg-refreshing-models = Refreshing live /v1/models across configured inference runtimes...\n\
cms-toast-models-refreshed = Live provider models refreshed\n\
cms-msg-generating-proposal = Running active inference proposal analysis...\n\
cms-toast-proposal-generated = Maturity proposal note generated\n\
cms-toast-proposal-updated = Proposal status updated\n\
cms-toast-tool-added = Tool added to Maturity Catalog\n\
cms-toast-copied = Copied text to clipboard\n\
nav-group-account = Акаунт\n\
nav-group-workspace = Робочий простір і доставка\n\
nav-group-admin = Адміністрування\n\
nav-group-writing = Письмо та співпраця\n\
nav-group-commerce = Оплата і доступ читачів\n\
nav-group-personalization = Персоналізація\n\
split-resize-aria = Змінити ширину бічної панелі\n\
groups-context-collab = Контекст співпраці\n\
groups-context-readers = Контекст читачів\n\
groups-context-custom = Власна група\n\
groups-builtin-badge = Вбудована\n\
groups-auto-readers-hint = Запрошення до співпраці автоматично додає учасника й до групи читачів.\n\
groups-also-include-label = Також включити в запрошення:\n\
groups-invite-readers-btn = Запросити до читачів\n\
notif-accept-btn = Прийняти\n\
notif-accepted-badge = Прийнято\n\
scratchpad-title-ph = Робоча назва або ідея...\n\
scratchpad-body-ph = Пишіть вільно тут — ваші правки синхронізуються наживо через Loro...\n\
scratchpad-collab-chip = Учасники\n\
scratchpad-invite-note-ph = Додайте коротку нотатку до запрошення...\n\
scratchpad-send-invite-btn = Запросити\n\
scratchpad-invite-btn = Запросити\n\
scratchpad-invite-sent-toast = Запрошення до чернетки надіслано\n\
scratchpad-readers-chk = Читачі\n\
scratchpad-collab-chk = Співавтори\n\
scratchpad-collabs-toggle-aria = Перемкнути панель учасників\n\
scratchpad-owner-title = Власник / Менеджер\n\
scratchpad-invited-title = Запрошено\n\
scratchpad-sync-active-aria = Синхронізація наживо\n\
scratchpad-sync-idle-aria = Loro синхронізовано\n\
notif-invite-email-pref-title = Запрошення для співавторів і читачів\n\
notif-invite-email-pref-desc = Надсилати сповіщення й листи під час запрошення учасників.\n\
scratchpad-cancel-btn = Скасувати\n\
scratchpad-no-candidates = Поки немає інших авторів для запрошення.\n\
scratchpad-status-invited = запрошений\n\
scratchpad-status-active = активний\n\
scratchpad-status-owner = власник\n\
scratchpad-in-collabs-badge = У співавторах\n\
scratchpad-create-work-btn = Створити твір\n\
scratchpad-work-created-badge = Твір\n\
scratchpad-synced-label = Loro синхронізовано\n\
scratchpad-syncing-label = Синхронізація Loro...\n\
scratchpad-editing-suffix = редагує\n\
scratchpad-switcher-label = Активна чернетка\n\
works-shared-empty = Поки що не створено жодного спільного твору.\n\
works-collab-count-suffix = учасників\n\
guides-header-sub = Покрокові посібники для старшокласників і студентів, які пишуть разом у ExoNovel.\n\
guides-group-start = Перші кроки\n\
guides-group-chapters = Розділи\n\
nav-collapse-sidebar = Згорнути бічну панель\n\
nav-expand-sidebar = Показати бічну панель\n\
status-away = Відійшов\n\
status-working = Працюю\n\
status-writing = Пишу\n\
status-offline = Офлайн\n\
presence-section-title = Статуси присутності\n\
presence-show-profile = Показувати мій статус у профілі\n\
presence-current-label = Поточний статус\n\
presence-manage-label = Власний список статусів\n\
presence-add-ph = Додати статус (напр. Мозковий штурм)...\n\
presence-add-btn = Додати статус\n\
presence-toast-saved = Статус оновлено\n\
profile-email-label = Ел. пошта акаунта\n\
profile-email-edit = Змінити ел. пошту\n\
profile-email-save = Зберегти ел. пошту\n\
profile-email-ph = ви@приклад.ua\n\
profile-email-toast-saved = Ел. пошту оновлено\n\
profile-email-unset = Пошту не вказано\n\
profile-referred-as = як\n\
profile-copy-did-aria = Копіювати did:peer\n\
device-acct-switch-title = Змінити акаунт на цьому пристрої\n\
device-acct-active = В мережі\n\
device-acct-forget = Видалити запам'ятований акаунт із цього пристрою\n\
device-acct-switched = Акаунт перемкнено\n\
device-acct-forgotten = Запам'ятований акаунт видалено\n\
device-acct-pending-did = Ключ очікується\n\
scratchpad-create-btn = Створити\n\
scratchpad-members-chip = Учасники\n\
scratchpad-in-members-badge = В учасниках\n\
persona-current-badge = Поточна\n\
profile-email-save-failed = Не вдалося оновити електронну пошту.\n\
scratchpad-invite-trigger = Запросити...\n\
scratchpad-readers-label = Читачі\n\
device-acct-add = Додати акаунт\n\
device-acct-switch-failed = Не вдалося перемкнути акаунт\n\
scratchpad-create-menu-aria = Оберіть формат твору для створення\n\
persona-menu-aria = Активна письменницька персона\n\
persona-active-label = Активна персона\n\
persona-manage-btn = Керування персонами...\n\
profile-email-sso-locked = Керується провайдером входу\n\
live-disconnected-aria = Потік оновлень від'єднано — повторне підключення\n\
live-idle-aria = Підключено до потоку оновлень (очікування)\n\
live-arriving-aria = Надходять живі оновлення спільноти\n\
scratchpad-occupancy-aria = Активні співавтори в цьому документі\n\
scratchpad-editing-title = редагує заголовок\n\
scratchpad-editing-body = редагує текст\n\
scratchpad-joined-notice = приєднався до чернетки\n\
scratchpad-left-notice = залишив(ла) чернетку\n\
scratchpad-tenant-conflict = Акаунт змінився під час синхронізації; оновіть сторінку або перемкніться назад, щоб повторити.\n\
scratchpad-joined-toast = Ви приєдналися до спільного документа\n\
scratchpad-invite-unavailable = Не вдалося відкрити запрошення до документа.\n\
profile-overview-invites-banner = Очікують на відповідь сповіщення для співавторів і читачів\n\
profile-overview-invites-btn = Переглянути в Групах і запрошеннях\n\
profile-incoming-title = Вхідні сповіщення для співавторів і читачів\n\
profile-incoming-sub = Приймайте запрошення, щоб писати разом наживо в документі або стежити як Читач.\n\
profile-incoming-empty = Наразі немає вхідних сповіщень для співавторів і читачів.\n\
profile-incoming-accept-btn = Прийняти й відкрити\n\
profile-incoming-role-collaborator = Співавтор\n\
profile-incoming-role-reader = Читач\n\
scratchpad-reading-prefix = Читання\n\
scratchpad-writing-with-prefix = Співавторство з\n\
scratchpad-readonly-badge = Лише читання\n",
        "fa" => "\
nav-sign-in = ورود\n\
nav-toggle-menu = باز و بسته کردن منوی ناوبری\n\
nav-privacy = سیاست حفظ حریم خصوصی\n\
nav-terms = شرایط استفاده از خدمات\n\
live-connection-title = اتصال سراسری جریان زنده\n\
ui-lang-aria = زبان رابط کاربری برنامه\n\
input-lang-aria = زبان نوشتار\n\
notifications-aria = اعلان‌ها\n\
switch-persona = تغییر شخصیت نویسندگی\n\
create-personas-prompt = شخصیت‌های نویسندگی خود را در نمایه بسازید\n\
default-persona-label = شخصیت پیش‌فرض\n\
active-badge = فعال\n\
mark-all-read = علامت‌گذاری همه به‌عنوان خوانده‌شده\n\
mark-read = خوانده شد\n\
no-notifications = هنوز اعلانی وجود ندارد.\n\
refresh-label = تازه‌سازی\n\
cancel-label = لغو\n\
dismiss-label = بستن\n\
save-changes-short = ذخیره\n\
confirm-label = تأیید\n\
copy-text-label = رونوشت متن\n\
pen-name-label = نام مستعار:\n\
pending-did-label = در انتظار did:peer\n\
workspace-desc = میز کار نویسندگی شما همه پروژه‌هایتان را در دسترس نگه می‌دارد — از اولین داستان کلاسی تا ساخت جهان‌های داستانی با دوستان و سرودن شعر. هر شخصیت، خط زمانی، صحنه و یادداشت با نام نویسنده شما ثبت می‌شود تا ایده‌هایتان را آزادانه به اشتراک بگذارید و مالکیت آثارتان را حفظ کنید.\n\
btn-profile-billing = نمایه، شخصیت‌ها و صورت‌حساب\n\
btn-connected-apps = برنامه‌های متصل و Google Docs\n\
btn-open-cms = گشودن MADR Docs CMS\n\
workspace-key-label = کلید فضای کار شخصیت فعال (did:peer)\n\
choose-image-btn = انتخاب تصویر نمایه\n\
persona-choose-avatar-btn = انتخاب آواتار شخصیت\n\
desk-start-eyebrow = آغاز یک پروژه جدید\n\
desk-start-title = امروز دوست دارید چه چیزی بنویسید؟\n\
desk-starter-novel-hint = آماده در قفسه: طرح داستان · کارت‌های شخصیت · پیش‌نویس فصل ۱ · خط زمانی جهان.\n\
desk-starter-article-hint = آماده در قفسه: ایده اصلی · طرح بخش‌ها · یادداشت منابع · پیش‌نویس نهایی.\n\
desk-starter-short-hint = آماده در قفسه: قلاب آغازین · نقطه عطف · ضربآهنگ شخصیت · پیش‌نویس صحنه.\n\
desk-starter-script-hint = آماده در قفسه: سرتیتر صحنه · فهرست بازیگران و صداها · طرح ضربآهنگ · صفحات فیلم‌نامه.\n\
desk-starter-poetry-hint = آماده در قفسه: پیش‌نویس بندها · یادداشت ریتم · ترتیب دفتر شعر · تقدیم‌نامه.\n\
desk-blocks-eyebrow = اجزای سازنده داستان\n\
desk-blocks-title = قفسه قطعات داستان شما\n\
desk-block-chars-title = شخصیت‌ها\n\
desk-block-chars-desc = قهرمانان، رقیبان و پیشینه آن‌ها را مدیریت کنید و شخصیت دوستتان را با حفظ نام پدیدآورنده به صحنه بیاورید.\n\
desk-block-plots-title = طرح‌ها\n\
desk-block-plots-desc = نقاط عطف و ضربآهنگ فصل‌ها را ترسیم کنید تا داستان از آغاز تا پایان روان پیش برود.\n\
desk-block-timelines-title = خط‌های زمانی\n\
desk-block-timelines-desc = ترتیب رویدادها و پیش‌درآمدها را بچینید — ایده‌آل برای داستان‌های معمایی، سه‌گانه‌ها و پروژه‌های گروهی.\n\
desk-block-themes-title = مضامین\n\
desk-block-themes-desc = پرسش‌های اصلی، حال‌وهوا و بن‌مایه‌های اثر را ثبت کنید تا همه هم‌نویسندگان هم‌سو بمانند.\n\
desk-scratchpad-eyebrow = چرک‌نویس\n\
desk-scratchpad-label = دفترچه ایده‌های فوری\n\
desk-scratchpad-title = یک ایده سریع یادداشت کنید\n\
desk-note-title-label = عنوان موقت یا سرنخ\n\
desk-note-title-ph = مثلاً باران روی پله‌های کتابخانه...\n\
desk-note-body-label = سطرهای آغازین یا طرح صحنه\n\
desk-note-body-ph = چند جمله یا دیالوگ بنویسید، یا زبان نوشتار را از بالا تغییر دهید...\n\
desk-note-keep-btn = سنجاق ایده روی میز\n\
desk-note-clear-btn = پاک کردن\n\
desk-note-pinned-msg = ایده در این نشست روی میز شما سنجاق شد\n\
guides-eyebrow = Dear World · راهنماها\n\
guides-sidebar-title = شروع کار\n\
guides-sidebar-sub = راهنماهای گام‌به‌گام برای نویسندگان دبیرستانی و دانشگاهی در ExoNovel.\n\
guides-open-desk-btn = رفتن به میز کار\n\
guides-signin-btn = برای شروع نوشتن وارد شوید\n\
guides-loading = در حال باز کردن راهنمای Dear World...\n\
guides-empty = برای شروع، یک فصل را از فهرست انتخاب کنید.\n\
toast-did-copied = شناسه did:peer رونوشت شد\n\
toast-switched-persona = شخصیت تغییر یافت\n\
oauth-connected-google = گوگل درایو و اسناد با موفقیت متصل شدند.\n\
theme-system-label = پوسته سیستم\n\
theme-light-label = پوسته روشن\n\
theme-dark-label = پوسته تیره\n\
fullscreen-enter-label = تمام‌صفحه\n\
fullscreen-exit-label = خروج از تمام‌صفحه\n\
fullscreen-unavailable = حالت تمام‌صفحه در این مرورگر یا قاب در دسترس نیست.\n\
role-admin = مدیر سیستم\n\
role-moderator = ناظر\n\
role-user = کاربر\n\
status-reader = خواننده\n\
status-pending = در انتظار\n\
status-suspended = تعلیق‌شده\n\
status-restricted = محدودشده\n\
status-manager = مدیر\n\
status-member = عضو\n\
landing-eyebrow = ExoNovel · وب، دسکتاپ و موبایل\n\
landing-title-row1 = نویسندگی خلاق مشارکتی\n\
landing-title-row2 = جایی که نویسندگان مالک آثار خود هستند\n\
landing-title-row3 = ...به اقتضای طراحی!\n\
landing-lead = ExoNovel یک پلتفرم نویسندگی خلاق مشارکتی و نشر محلی-اول برای نویسندگان، هم‌نویسندگان و گروه‌های ادبی است. رمان، مقاله، داستان کوتاه، فیلم‌نامه و شعر را با حفظ مالکیت رمزنگاری‌شده دست‌نوشته‌های خود بنویسید.\n\
landing-cta = ورود به ExoNovel\n\
landing-cap-aria = قابلیت‌های پلتفرم\n\
landing-prev-slide = اسلاید قبلی\n\
landing-next-slide = اسلاید بعدی\n\
slide-1-tab = نوشته شما، حقوق شما\n\
slide-1-title = با هم بسازید، اما مالک هر ایده خود باقی بمانید\n\
slide-1-p1 = ExoNovel فضایی است که می‌توانید به‌تنهایی بنویسید یا به‌صورت زنده با دوستان و گروه‌ها همکاری کنید. به‌جای گم شدن سهم نویسندگان در اسناد مشترک شلوغ، هر شخصیت، طرح، خط زمانی، مضمون و صحنه همراه با یادداشت‌های شما به پدیدآورنده‌اش منتسب می‌ماند.\n\
slide-1-p2 = همکاری هرگز به بهای از دست دادن اثر شما تمام نمی‌شود. شما تعیین می‌کنید چه چیزی خصوصی بماند، چه بخشی در گروه ویرایش شود و چه بخشی با نام غیرمتمرکز شما بازآفرینی گردد.\n\
slide-2-tab = یک پدیدآورنده، چندین شخصیت\n\
slide-2-title = یک هویت مستقل، به تعداد دلخواه شخصیت نویسندگی\n\
slide-2-p1 = نوشتن داستان علمی‌تخیلی با دوستان، شعر با نام مستعار و جستار با نام واقعی نباید شما را مجبور به ساخت چند حساب کند. هر شخصیت در ExoNovel نام نمایشی، زندگی‌نامه و آواتار مستقل خود را دارد.\n\
slide-2-p2 = بین شخصیت‌ها به‌سرعت جابه‌جا شوید در حالی که همه پروژه‌ها زیر کلید غیرمتمرکز P2P شما ایمن می‌مانند.\n\
slide-3-tab = همه‌جا بنویسید\n\
slide-3-title = آنلاین و آفلاین، همگام در همه دستگاه‌ها\n\
slide-3-p1 = در مرورگر به‌صورت آنلاین بنویسید یا بدون اینترنت با برنامه‌های رایگان لینوکس، مک، ویندوز، اندروید و آی‌او‌اس ادامه دهید. همگام‌سازی همکاری میان نویسندگان رایگان است و اشتراک اختیاری تنها برای همگام‌سازی خودکار پیش‌نویس‌های شخصی خودتان میان دستگاه‌ها و وب است.\n\
slide-3-p2 = صحنه‌ای را در راه با گوشی آغاز کنید و فصل را بعداً در لپ‌تاپ صیقل دهید.\n\
slide-4-tab = اتصال به روش خودتان\n\
slide-4-title = ابزارهایتان را متصل کنید و آزادی کامل را نگه دارید\n\
slide-4-p1 = نوشته‌های شما نباید درون یک سرویس حبس شوند. روش ورود دلخواهتان را انتخاب کنید و برای پشتیبان‌گیری و خروجی گرفتن، فضای ابری متصل کنید.\n\
slide-4-p2 = همه‌چیز در ExoNovel بدون وابستگی انحصاری در کنار هم کار می‌کند.\n\
landing-modes-title = در وب، روی دستگاه و همگام با هم\n\
landing-modes-sub = در مرورگر و برنامه‌های رایگان دستگاه‌های خود رایگان بنویسید. همکاری با دیگر نویسندگان همیشه رایگان همگام‌سازی می‌شود.\n\
mode-free-badge = همیشه رایگان\n\
mode-free-title = در وب و روی دستگاه شما\n\
mode-free-desc = در مرورگرها و برنامه‌های رایگان لینوکس، مک، ویندوز، اندروید و آی‌او‌اس با دوستانتان بنویسید و همگام بمانید.\n\
mode-monthly-badge = همگام‌سازی شخصی\n\
mode-monthly-title = همگام‌سازی شخصی — ۹ دلار در ماه\n\
mode-monthly-desc = همگام‌سازی رمزنگاری‌شده سرتاسری پیش‌نویس‌های آفلاین دستگاه‌هایتان با نمایه وب (معادل ۹ دلار ماهانه).\n\
mode-annual-badge = همگام‌سازی سالانه\n\
mode-annual-title = همگام‌سازی شخصی — ۹۰ دلار در سال\n\
mode-annual-desc = همگام‌سازی خودکار کامل میان دستگاه‌های شخصی و نمایه وب شما (دو ماه رایگان در طرح سالانه).\n\
landing-formats-title = قالب خود را برگزینید و بنویسید\n\
landing-formats-sub = چه رمان بنویسید، چه مقاله کلاسی یا فیلم‌نامه کوتاه، با ساختاری تمیز آغاز کنید.\n\
format-novel-title = رمان‌ها\n\
format-novel-desc = جهان‌ها، شخصیت‌ها، پیچش‌های داستانی و فصل‌ها را یکجا سامان دهید.\n\
format-article-title = مقالات و غیرداستانی\n\
format-article-desc = ایده‌ها و پژوهش‌ها را به جستارها و مقالات دقیق با منابع منظم تبدیل کنید.\n\
format-short-title = داستان کوتاه\n\
format-short-desc = آغاز، گره‌افکنی و پایان را برای داستانک‌ها و مجموعه‌ها صیقل دهید.\n\
format-screenplay-title = فیلم‌نامه\n\
format-screenplay-desc = صحنه‌ها و گفتگوها را با قالب‌بندی استاندارد فیلم‌نامه‌نویسی بنویسید.\n\
format-poetry-title = شعر\n\
format-poetry-desc = وزن، بندها و شکست سطرها را دقیقاً همان‌جا که می‌گذارید حفظ کنید.\n\
signin-back-home = ← بازگشت\n\
signin-title = ورود به ExoNovel\n\
signin-subtitle = برای بازیابی شناسه معتبر did:peer و گشودن میز کار خود وارد شوید.\n\
signin-checking-session = در حال بررسی نشست فعلی...\n\
signin-invite-badge = دعوت‌نامه شخصی\n\
signin-invited-group = شما را به این گروه در ExoNovel دعوت کرده است:\n\
signin-invited-platform = شما را به ExoNovel دعوت کرده است.\n\
signin-create-heading = ساخت حساب کاربری\n\
signin-continue-heading = ادامه به ExoNovel\n\
signin-or-email = یا با ایمیل\n\
signin-name-label = نام\n\
signin-email-label = ایمیل\n\
signin-password-label = گذرواژه\n\
signin-authenticating = در حال احراز هویت...\n\
signin-create-btn = ساخت حساب کاربری\n\
signin-submit-btn = ورود\n\
signin-have-account = حساب دارید؟ وارد شوید\n\
signin-need-account = حساب ندارید؟ بسازید\n\
signin-auth-failed = احراز هویت ناموفق بود.\n\
footer-brand-prefix = ExoNovel از\n\
privacy-page-title = سیاست حفظ حریم خصوصی — ExoNovel\n\
privacy-effective = تاریخ اجرا و آخرین به‌روزرسانی: ۲۴ نوامبر ۲۰۲۶\n\
privacy-heading = سیاست حفظ حریم خصوصی ExoNovel\n\
privacy-intro = پلتفرم ExoNovel توسط Exosystems اداره می‌شود و در این سند چگونگی جمع‌آوری، استفاده و حفاظت از داده‌های شخصی و Google API شرح داده شده است.\n\
privacy-s1-title = ۱. اطلاعاتی که گردآوری می‌کنیم\n\
privacy-s1-intro = تنها داده‌های موردنیاز برای ورود، فضای همکاری و قابلیت‌هایی که خودتان فعال می‌کنید جمع‌آوری می‌شود:\n\
privacy-s1-google-label = داده‌های ورود با گوگل (openid, email, profile): \n\
privacy-s1-google-body = ایمیل تأییدشده، نام نمایشی، تصویر نمایه و زبان.\n\
privacy-s1-drive-label = دسترسی اختیاری گوگل درایو: \n\
privacy-s1-drive-body = تنها با اجازه مستقیم شما برای پشتیبان‌گیری از فایل‌های Markdown و Google Docs.\n\
privacy-s1-profile-label = اطلاعات نمایه نویسنده: \n\
privacy-s1-profile-body = نام، نام مستعار، زندگی‌نامه، وب‌سایت، منطقه زمانی، زبان‌ها، تصاویر آواتار و کلید did:peer.\n\
privacy-s1-works-label = دست‌نوشته‌ها و سوابق همکاری: \n\
privacy-s1-works-body = آثار، اجزای داستان، شخصیت‌ها، عضویت در گروه‌ها و دعوت‌نامه‌ها.\n\
privacy-s1-sec-label = امنیت و تشخیص خطای فنی: \n\
privacy-s1-sec-body = زمان ورود، نشانی IP و گزارش‌های سلامت برای محافظت از حساب‌ها.\n\
privacy-s2-title = ۲. کوکی‌ها و حافظه مرورگر\n\
privacy-s2-body = ExoNovel فقط از کوکی‌های ضروری HttpOnly نشست استفاده می‌کند و هیچ ردیاب تبلیغاتی ندارد.\n\
privacy-s3-title = ۳. نحوه استفاده از اطلاعات\n\
privacy-s3-li1 = احراز هویت نشست و بازیابی شناسه did:peer.\n\
privacy-s3-li2 = نمایش نام مستعار، آواتار و جهت چینش زبان (از جمله راست‌به‌چپ).\n\
privacy-s3-li3 = مدیریت گروه‌های همکاری و انتساب نویسندگان.\n\
privacy-s3-li4 = پشتیبان‌گیری در گوگل درایو به درخواست شما.\n\
privacy-s3-li5 = ارسال ایمیل‌های اطلاع‌رسانی و امنیتی از notes@exosystems.net یا support@exosystems.net.\n\
privacy-s3-li6 = پیشگیری از سوءاستفاده و حفظ امنیت پلتفرم.\n\
privacy-s4-title = ۴. سیاست داده‌های کاربر Google API (کاربرد محدود)\n\
privacy-s4-intro = استفاده از داده‌های دریافتی از Google APIs کاملاً مطابق با Google API Services User Data Policy و الزامات Limited Use است.\n\
privacy-s4-li1-label = بدون فروش داده و تبلیغات: \n\
privacy-s4-li1-body = داده‌های شما و دست‌نوشته‌هایتان هرگز فروخته یا به شبکه‌های تبلیغاتی واگذار نمی‌شوند.\n\
privacy-s4-li2-label = بدون آموزش مدل‌های عمومی هوش مصنوعی: \n\
privacy-s4-li2-body = فایل‌های گوگل درایو و دست‌نوشته‌های خصوصی شما برای آموزش مدل‌های عمومی هوش مصنوعی به کار نمی‌روند.\n\
privacy-s4-li3-label = بدون تولید تصویر و منع مطلق AI NCII: \n\
privacy-s4-li3-body = ExoNovel ابزار متنی است و محتوای غیررضایت‌مندانه را به‌شدت ممنوع می‌کند.\n\
privacy-s4-li4-label = محدودیت دسترسی کارکنان: \n\
privacy-s4-li4-body = کارکنان بدون رضایت صریح شما یا الزام قانونی به فایل‌های خصوصی دسترسی ندارند.\n\
privacy-s5-title = ۵. نگهداری و حفاظت رمزنگاری‌شده\n\
privacy-s5-body = ارتباطات با HTTPS/TLS رمزنگاری شده و همگام‌سازی همتا‌به‌همتای Willow و iroh در دستگاه رمزنگاری می‌شود.\n\
privacy-s6-title = ۶. لغو دسترسی و حذف داده‌ها\n\
privacy-s6-li1-label = قطع اتصال گوگل درایو: \n\
privacy-s6-li1-body = هر زمان در تنظیمات -> برنامه‌های متصل یا https://myaccount.google.com/permissions قابل لغو است.\n\
privacy-s6-li2-label = درخواست خروجی یا حذف حساب: \n\
privacy-s6-li2-body = به support@exosystems.net یا exonomyapp@gmail.com ایمیل بزنید تا ظرف ۳۰ روز انجام شود.\n\
privacy-s7-title = ۷. نگهداری داده و حریم خصوصی کودکان\n\
privacy-s7-body = داده‌ها تا زمان فعال بودن حساب نگهداری می‌شوند؛ خدمات برای افراد بالای ۱۳ سال (یا ۱۶ سال حسب قانون محلی) است.\n\
privacy-s8-title = ۸. اطلاعات تماس\n\
privacy-s8-body = پرسش‌های حریم خصوصی را به support@exosystems.net یا exonomyapp@gmail.com بفرستید.\n\
terms-page-title = شرایط استفاده از خدمات — ExoNovel\n\
terms-effective = تاریخ اجرا و آخرین به‌روزرسانی: ۲۴ نوامبر ۲۰۲۶\n\
terms-heading = شرایط استفاده از خدمات ExoNovel\n\
terms-intro = با استفاده از ExoNovel با این شرایط و سیاست حفظ حریم خصوصی (/privacy) موافقت می‌کنید.\n\
terms-s1-title = ۱. مالکیت آثار خلاقانه شما\n\
terms-s1-body = تمام حقوق و کپی‌رایت دست‌نوشته‌ها، شخصیت‌ها، طرح‌ها و فیلم‌نامه‌های شما متعلق به خودتان است.\n\
terms-s2-title = ۲. حساب‌ها، کلیدها و استفاده مجاز\n\
terms-s2-body = مسئولیت حفظ اطلاعات ورود و کلیدهای دستگاه did:peer بر عهده شماست.\n\
terms-s3-title = ۳. محتوای ممنوعه و انطباق با قوانین Google APIs\n\
terms-s3-intro = محتوای آسیب‌زا یا غیرقانونی اکیداً ممنوع است:\n\
terms-s3-li1-label = منع مطلق AI NCII: \n\
terms-s3-li1-body = ایجاد یا انتشار تصاویر غیراخلاقی بدون رضایت و دیپ‌فیک ممنوع است.\n\
terms-s3-li2-label = محتوای غیرقانونی و آزار: \n\
terms-s3-li2-body = هرگونه آزار، نفرت‌پراکنی و نقض کپی‌رایت منجر به تعلیق فوری حساب می‌شود.\n\
terms-s4-title = ۴. برنامه‌های خارجی متصل\n\
terms-s4-body = اتصال گوگل درایو تنها با اجازه شما فعال شده و در هر زمان قابل قطع است.\n\
terms-s5-title = ۵. دسترس‌پذیری و تماس\n\
terms-s5-body = پشتیبانی: support@exosystems.net و exonomyapp@gmail.com.\n\
preferences-subtitle = تنظیمات حساب، زبان‌ها، نمای کلی همگام‌سازی و کانال‌های اعلان (خریدها و طرح‌ها در نمایه قرار دارند).\n\
preferences-nav-aria = بخش‌های تنظیمات\n\
sec-account = حساب و هویت مستقل\n\
sec-connected-apps = برنامه‌های متصل و Google Docs\n\
sec-appearance-langs = زبان‌ها ({ $count })\n\
sec-sync-storage = وب، دستگاه و همگام‌سازی همکاری\n\
sec-notifications = کانال‌های اعلان\n\
sec-admin-allowlist = فهرست دسترسی اسناد و حساب‌ها\n\
account-title = حساب و هویت مستقل\n\
save-account-btn = ذخیره تنظیمات حساب\n\
upload-avatar-label = بارگذاری تصویر نمایه (WebP 64px / 256px / 1024px)\n\
root-identity-label = هویت ریشه (did:peer)\n\
display-name-label = نام نمایشی\n\
pen-name-field-label = نام مستعار پیش‌فرض\n\
website-label = وب‌سایت\n\
location-label = موقعیت مکانی و منطقه زمانی\n\
preferred-format-label = قالب نوشتاری ترجیحی\n\
timezone-label = منطقه زمانی\n\
author-bio-label = زندگی‌نامه نویسنده\n\
format-opt-novel = رمان\n\
format-opt-article = مقاله و غیرداستانی\n\
format-opt-short = داستان کوتاه\n\
format-opt-screenplay = فیلم‌نامه\n\
format-opt-poetry = شعر\n\
appearance-title = معماری دوزبانه ({ $count } زبان)\n\
appearance-desc = زبان برنامه منوها، ناوبری و جهت چیدمان را کنترل می‌کند (راست‌به‌چپ خودکار برای عربی، عبری و فارسی). زبان نوشتار ویرایشگرها را مستقلاً تنظیم می‌کند.\n\
offline-packs-title = بسته‌های زبان آفلاین غیرمتمرکز\n\
offline-packs-desc = نسخه‌های نصبی ExoNovel هر بسته زبان انتخابی را مستقیماً از فضای نام عمومی Willow دریافت می‌کنند:\n\
save-theme-lang-btn = ذخیره تنظیمات زبان\n\
sync-title = نوشتن در وب، روی دستگاه و همگام‌سازی همکاری\n\
sync-sub = در مرورگر و به‌صورت آفلاین روی دستگاه‌ها رایگان بنویسید. همگام‌سازی همکاری بین نویسندگان همه‌جا رایگان است.\n\
sync-m1-title = در وب (رایگان)\n\
sync-m1-desc = فضای ابری در هر مرورگر با همکاری زنده بین نویسندگان و گروه‌ها.\n\
sync-m2-title = روی دستگاه شما (رایگان)\n\
sync-m2-desc = ذخیره‌سازی آفلاین-اول در ویندوز، مک، لینوکس، اندروید و آی‌او‌اس.\n\
sync-m3-title = همگام‌سازی دستگاه‌های خودتان (۹ دلار/ماه · ۹۰ دلار/سال)\n\
sync-m3-desc = همگام‌سازی رمزنگاری‌شده سرتاسری میان پیش‌نویس‌های آفلاین دستگاه‌های شما و نمایه وب.\n\
sync-collab-title = همکاری با سایر نویسندگان همه‌جا رایگان است\n\
sync-collab-desc = همگام‌سازی بین هم‌نویسندگان به‌طور خودکار و رایگان انجام می‌شود؛ تنها همگام‌سازی محتوای دستگاه‌های شخصی خودتان با نمایه وب مشمول هزینه است.\n\
sync-zk-title = حریم خصوصی رمزنگاری‌شده دانش صفر\n\
sync-zk-desc = پیش‌نویس‌های همگام‌سازی‌شده پیش از عبور از سرور رله توسط فرستنده رمزنگاری می‌شوند.\n\
sync-manage-in-profile = مشاهده طرح‌های همگام‌سازی در نمایه →\n\
notif-channels-title = کانال‌های تحویل چندپلتفرمی\n\
notif-email-prefix = سرویس ایمیل تراکنشی (notes@exosystems.net)\n\
notif-email-active = · تحویل ایمیل فعال است\n\
notif-email-unset = · اعتبارنامه ایمیل پیکربندی نشده\n\
notif-send-test = ارسال اعلان و ایمیل آزمایشی\n\
notif-in-app-title = اعلان زنده درون‌برنامه‌ای\n\
notif-in-app-desc = تحویل فوری از طریق جریان زنده دائمی.\n\
notif-web-push-title = اعلان‌های مرورگر وب\n\
notif-web-push-desc = اعلان بومی سیستم‌عامل از طریق API مرورگر.\n\
notif-native-push-title = دستگاه‌های پوش بومی (UnifiedPush، FCM، APNs، WNS، لینوکس)\n\
notif-email-title = ایمیل‌های تراکنشی (یادداشت‌های ExoNovel)\n\
notif-digest-label = بسامد خلاصه ایمیل\n\
notif-digest-instant = ایمیل فوری\n\
notif-digest-daily = خلاصه روزانه\n\
notif-digest-off = ایمیل غیرفعال\n\
notif-security-title = هشدارهای امنیتی و ورود\n\
notif-security-desc = هشدار هنگام ورود هویت مستقل شما در دستگاه جدید.\n\
notif-maturity-title = هشدارهای اسکنر نسخه‌های وابسته\n\
notif-maturity-desc = اطلاع‌رسانی هنگام انتشار نسخه‌های جدید وابستگی‌ها.\n\
notif-save-btn = ذخیره تنظیمات کانال‌ها\n\
devices-title = نقاط پایانی پوش دستگاه‌های ثبت‌شده (AOTA)\n\
devices-sub = پشتیبانی از UnifiedPush، FCM، APNs، WNS و Web Push.\n\
device-platform-label = پلتفرم\n\
device-transport-label = پروتکل پوش\n\
device-label-field = برچسب دستگاه\n\
device-token-label = نشانی یا توکن دستگاه\n\
device-token-ph = https://push.example.org/... یا توکن FCM/APNs\n\
device-register-btn = ثبت نقطه پایانی پوش\n\
device-th-label = برچسب\n\
device-th-platform = پلتفرم\n\
device-th-transport = پروتکل\n\
device-th-last-seen = آخرین بازدید\n\
device-plat-android = اندروید\n\
device-plat-ios = آی‌او‌اس\n\
device-plat-linux = لینوکس\n\
device-plat-macos = مک\n\
device-plat-windows = ویندوز\n\
device-plat-web = مرورگر وب\n\
device-tr-unifiedpush = UnifiedPush (استاندارد باز)\n\
device-tr-fcm = FCM (Firebase Cloud Messaging)\n\
device-tr-apns = APNs (Apple Push Notification service)\n\
device-tr-wns = WNS (Windows Push Notification Services)\n\
device-tr-webpush = Web Push (VAPID)\n\
admin-allowlist-title = فهرست دسترسی مستندات\n\
admin-allowlist-sub = تعیین می‌کند چه کسانی می‌توانند MADR 4.0.0 CMS را ببینند. روی هر did:peer پایین کلیک کنید تا پر شود.\n\
admin-grant-ph = did:peer:4z... یا ایمیل\n\
admin-note-ph = یادداشت\n\
admin-save-access-btn = ذخیره دسترسی\n\
admin-th-user = کاربر\n\
admin-th-email = ایمیل\n\
admin-th-status = وضعیت\n\
admin-th-actions = عملیات\n\
admin-remove-btn = حذف\n\
admin-owner-badge = مالک\n\
admin-accounts-title = حساب‌های ثبت‌شده و نقش‌ها\n\
admin-th-role = نقش\n\
admin-th-did-populate = did:peer (برای انتخاب کلیک کنید)\n\
admin-th-provider = ارائه‌دهنده\n\
admin-display-name-ph = نام نمایشی\n\
admin-pen-name-ph = نام مستعار\n\
admin-save-account-btn = ذخیره تغییرات حساب\n\
preferences-msg-avatar-size = حجم تصویر آواتار نباید بیش از ۲ مگابایت باشد.\n\
preferences-msg-avatar-processing = در حال پردازش اندازه‌های آواتار...\n\
preferences-msg-avatar-saved = آواتار ذخیره شد.\n\
preferences-msg-saved = تنظیمات ذخیره شد.\n\
preferences-toast-saved = تنظیمات ذخیره شد\n\
preferences-toast-notif-saved = کانال‌های اعلان به‌روزرسانی شد\n\
preferences-toast-device-reg = دستگاه پوش ثبت شد\n\
preferences-toast-test-sent = اعلان و ایمیل آزمایشی ارسال شد\n\
preferences-msg-allowlist-updated = فهرست دسترسی به‌روزرسانی شد.\n\
preferences-toast-tier-updated = سطح دسترسی به‌روزرسانی شد\n\
preferences-toast-entry-removed = ورودی حذف شد\n\
preferences-msg-account-updated = حساب به‌روزرسانی شد.\n\
preferences-toast-perm = مجوز اعلان مرورگر:\n\
connected-apps-title = برنامه‌های متصل و Google Docs\n\
connected-apps-desc = ورود اصلی فقط از مجوزهای هویتی کمینه استفاده می‌کند. گوگل درایو و اسناد را برای پشتیبان‌گیری از آثار خود اینجا متصل کنید.\n\
google-drive-docs-title = گوگل درایو و Google Docs\n\
connect-google-btn = اتصال گوگل درایو و اسناد\n\
reconnect-google-btn = اتصال مجدد گوگل\n\
disconnect-revoke-btn = قطع اتصال و لغو مجوز\n\
status-connected = متصل\n\
status-not-connected = متصل نیست\n\
status-revoked = لغوشده\n\
conn-primary-signin-title = روش‌های ورود اصلی (فقط هویت)\n\
conn-loading-accounts = در حال بارگذاری حساب‌های متصل...\n\
conn-session-auth = احراز هویت شده با نشست فعال.\n\
conn-signin-linked = ورود متصل\n\
conn-scopes-prefix = مجوزها:\n\
conn-auth-acct-fallback = حساب گوگل مجاز\n\
conn-drive-optional-desc = مجوز اختیاری دسترسی به فایل‌های برگزیده (drive.file).\n\
conn-revoke-confirm-msg = توکن‌های گوگل درایو و اسناد لغو شود؟ ورود اصلی شما به ExoNovel حفظ می‌شود.\n\
conn-revoke-confirm-btn = تأیید لغو\n\
conn-redirect-configured = OAuth Redirect URI (پیکربندی‌شده)\n\
conn-redirect-missing = اعتبارنامه OAuth سرور موردنیاز است\n\
conn-copy-uri-btn = رونوشت URI\n\
conn-toast-uri-copied = نشانی بازگشت رونوشت شد\n\
drive-ws-title = فضای کار گوگل درایو و اسناد\n\
drive-ws-sub = ساخت اسناد گوگل قابل ویرایش از Markdown، مرور پوشه‌ها و مدیریت زباله‌دان.\n\
drive-new-doc-btn = + سند گوگل جدید\n\
drive-new-folder-btn = + پوشه جدید\n\
drive-viewing-trash = نمای زباله‌دان\n\
drive-trash-btn = زباله‌دان\n\
drive-refresh-files = تازه‌سازی فایل‌ها\n\
drive-ready-suffix = در Google Docs آماده است.\n\
drive-open-gdocs = گشودن در Google Docs ↗\n\
drive-new-folder-ph = نام پوشه جدید...\n\
drive-create-folder-btn = ساخت پوشه\n\
drive-doc-title-label = عنوان سند\n\
drive-doc-title-ph = فصل ۱ — طرح کلی\n\
drive-target-fmt-label = قالب هدف\n\
drive-fmt-gdoc = سند گوگل (قابل ویرایش)\n\
drive-fmt-md = Markdown (.md)\n\
drive-md-content-label = محتوای Markdown\n\
drive-md-content-ph = # عنوان — صحنه یا یادداشت خود را بنویسید...\n\
drive-save-btn = ذخیره در گوگل درایو / اسناد\n\
drive-my-drive-root = درایو من\n\
drive-search-ph = جستجو در درایو...\n\
drive-search-btn = جستجو\n\
drive-loading-files = در حال دریافت فایل‌ها از گوگل درایو...\n\
drive-th-name = نام\n\
drive-th-type = نوع\n\
drive-th-modified = آخرین تغییر\n\
drive-th-actions = عملیات\n\
drive-mime-folder = پوشه\n\
drive-mime-gdoc = سند گوگل\n\
drive-mime-gsheet = کاربرگ گوگل\n\
drive-mime-gslides = اسلاید گوگل\n\
drive-mime-md = Markdown (.md)\n\
drive-mime-txt = متن\n\
drive-mime-file = فایل\n\
drive-save-inline = ذخیره\n\
drive-open-doc-btn = گشودن ↗\n\
drive-open-btn = گشودن ↗\n\
drive-preview-btn = پیش‌نمایش\n\
drive-rename-btn = تغییر نام\n\
drive-restore-btn = بازیابی\n\
drive-delete-forever-btn = حذف همیشگی\n\
drive-trash-item-btn = زباله‌دان\n\
drive-confirm-perm-delete = حذف دائمی تأیید شود؟\n\
drive-empty-files = فایلی یافت نشد. روی «+ سند گوگل جدید» کلیک کنید.\n\
drive-close-preview = بستن پیش‌نمایش\n\
drive-toast-doc-copied = متن سند رونوشت شد\n\
conn-msg-list-err = دریافت فهرست فایل‌های گوگل درایو ناموفق بود.\n\
conn-msg-load-err = بارگذاری برنامه‌های متصل ناموفق بود.\n\
conn-msg-revoking = در حال لغو توکن‌های گوگل...\n\
conn-msg-revoked = اتصال گوگل درایو قطع و توکن‌ها لغو شدند.\n\
conn-toast-revoked = دسترسی گوگل درایو لغو شد\n\
conn-msg-revoke-err = لغو مجوز گوگل ناموفق بود.\n\
conn-msg-creating-folder = در حال ساخت پوشه...\n\
conn-toast-folder-created = پوشه در گوگل درایو ساخته شد\n\
conn-msg-folder-err = ساخت پوشه ناموفق بود.\n\
conn-msg-doc-required = عنوان و متن Markdown هر دو الزامی هستند.\n\
conn-msg-converting-gdoc = در حال تبدیل Markdown به سند گوگل...\n\
conn-msg-uploading-md = در حال بارگذاری فایل Markdown در درایو...\n\
conn-toast-doc-saved = سند در گوگل درایو / اسناد ذخیره شد\n\
conn-msg-preview-err = پیش‌نمایش ناموفق بود.\n\
conn-toast-item-updated = مورد درایو به‌روزرسانی شد\n\
conn-msg-action-err = عملیات ناموفق بود.\n\
tab-overview = نمای کلی\n\
tab-works = آثار\n\
tab-groups = گروه‌ها و دعوت‌نامه‌ها\n\
tab-wallet = کیف پول\n\
tab-paywalls = دسترسی پولی\n\
tab-plans = طرح‌ها\n\
tab-personas = شخصیت‌ها\n\
tab-langs-alerts = زبان‌ها و اعلان‌ها\n\
profile-tabs-aria = بخش‌های نمایه\n\
profile-overview-title = نمای کلی هویت عمومی پدیدآورنده\n\
profile-overview-desc = هویت ریشه مستقل شما آثار، شخصیت‌ها، دعوت‌نامه‌های گروه، پرداخت‌های نویسنده و خرید خوانندگان را پیوند می‌دهد.\n\
active-persona-label = شخصیت فعال\n\
profile-sync-plan-label = طرح همگام‌سازی شخصی:\n\
personas-label = شخصیت‌ها\n\
groups-label = گروه‌ها\n\
referrals-label = معرفی‌ها\n\
profile-referred-by = دعوت‌شده به ExoNovel توسط:\n\
profile-personas-unit = کلید فضای کار\n\
profile-groups-unit = گروه همکاری\n\
profile-referrals-unit = نویسنده پیوسته\n\
works-title = آثار تألیفی و انشعاب‌یافته\n\
works-desc = هر دست‌نوشته ویرایش‌های مشترک Loro CRDT و دسترسی‌های Willow Meadowcap متصل به شخصیت فعال شما را نگه می‌دارد.\n\
works-novels-title = رمان‌ها و داستان‌های دنباله‌دار\n\
works-novels-desc = فصل‌ها و صحنه‌ها با سطوح رایگان یا پولی قابل تنظیم در بخش دسترسی پولی.\n\
works-scripts-title = فیلم‌نامه‌ها و شعر\n\
works-scripts-desc = ویرایشگر چندزبانه ({ $count } زبان + راست‌به‌چپ) با مکان‌نماهای زنده همکاری.\n\
groups-title = گروه‌ها و مدیران\n\
groups-composer-label = سازنده گروه\n\
groups-name-label = نام گروه\n\
groups-name-ph = مثلاً ویراستاران گلچین\n\
groups-desc-label = توضیحات\n\
groups-desc-ph = موضوع همکاری این گروه\n\
groups-create-btn = ساخت گروه\n\
groups-invite-btn = دعوت به گروه\n\
groups-set-member-btn = تنظیم به‌عنوان عضو\n\
groups-assign-mgr-btn = انتصاب مدیر\n\
invites-title = دعوت‌نامه‌ها و معرفی‌ها\n\
invites-sub = نویسندگان را دعوت کنید و عضویت‌های جدید را ببینید.\n\
invites-create-btn = ساخت پیوند دعوت\n\
invites-th-scope = محدوده دعوت\n\
invites-th-link = پیوند دعوت\n\
invites-th-uses = دفعات استفاده\n\
invites-th-created = تاریخ ساخت\n\
invites-scope-general = دعوت‌نامه عمومی ExoNovel\n\
wallet-tab-title = کیف‌پول‌ها و روش‌های پرداخت متصل\n\
wallet-tab-sub = روش دریافت حق‌التألیف و پرداخت هزینه همگام‌سازی شخصی را انتخاب کنید.\n\
wallet-selected-rail-title = روش تسویه فعال\n\
wallet-selected-rail-desc = برای فعال‌سازی طرح همگام‌سازی یا دریافت پرداخت استفاده می‌شود.\n\
wallet-card-desc = کارت‌های بانکی، Apple Pay، Google Pay و ارزهای محلی.\n\
wallet-solana-desc = پرداخت آنی استیبل‌کوین و بازگشایی فوری برای خوانندگان.\n\
wallet-btc-desc = فاکتورهای کم‌هزینه Lightning برای ریزپرداخت‌ها و اشتراک.\n\
ledger-wallet-title = تراکنش‌ها و رسیدهای کیف‌پول\n\
ledger-wallet-sub = فهرست کامل درآمد نویسنده، خرید خواننده و هزینه‌های همگام‌سازی.\n\
paywalls-title = دسترسی پولی نویسنده و خوانندگان\n\
paywalls-sub = تعیین کنید کدام فصل‌ها رایگان بمانند و کدام با پرداخت باز شوند — همراه با تقسیم خودکار سهم هم‌نویسندگان.\n\
paywalls-free-tier-title = فصل‌های عمومی رایگان\n\
paywalls-free-tier-desc = فصل‌های آغازین یا کل کتاب را برای همه باز نگه دارید.\n\
paywalls-unlock-title = قفل پولی داستان و فصل\n\
paywalls-unlock-desc = قیمت‌گذاری مستقیم با ارز دلخواه از طریق کارت و رمزارز.\n\
paywalls-splits-title = تقسیم درآمد هم‌نویسندگان\n\
paywalls-splits-desc = درآمد همکاری گروهی به‌طور شفاف به نام هر پدیدآورنده ثبت می‌شود.\n\
paywalls-ledger-title = فعالیت خرید و بازگشایی آثار\n\
paywalls-ledger-sub = آثاری که خریده‌اید و پرداخت‌های خوانندگان برای آثار پولی شما.\n\
paywalls-empty = هنوز هیچ رسید خرید یا فروشی ثبت نشده است.\n\
plans-title = دسترسی نوشتن و طرح‌های همگام‌سازی شخصی\n\
plans-sub = نوشتن در وب و دستگاه رایگان است و همگام‌سازی تیمی همیشه رایگان می‌ماند. طرح پولی تنها برای همگام‌سازی دستگاه‌های شخصی خودتان با نمایه وب است.\n\
plans-payment-rail-note = روش پرداخت انتخابی\n\
plans-change-wallet-btn = پیکربندی در کیف‌پول →\n\
plans-free-title = وب، دستگاه و همکاری (رایگان)\n\
plans-free-desc = نوشتن رایگان در وب و دستگاه و همگام‌سازی رایگان با گروه نویسندگان.\n\
wallet-peer-prefix = همتای گیرنده سرویس ExoNovel:\n\
wallet-currency-label = ارز محلی\n\
wallet-rail-label = روش پرداخت پیش‌فرض (AOTA)\n\
wallet-cur-usd = USD ($9/mo · $90/yr)\n\
wallet-cur-eur = EUR (€9/mo · €90/yr)\n\
wallet-cur-gbp = GBP (£7/mo · £70/yr)\n\
wallet-cur-pln = PLN (36 zł/mo · 360 zł/yr)\n\
wallet-cur-ngn = NGN (₦13,500/mo · ₦135,000/yr)\n\
wallet-cur-kes = KES (KSh 1,200/mo · KSh 12,000/yr)\n\
wallet-cur-inr = INR (₹750/mo · ₹7,500/yr)\n\
wallet-cur-brl = BRL (R$45/mo · R$450/yr)\n\
wallet-rail-card = کارت بانکی / درگاه ارز محلی\n\
wallet-rail-solana = Solana Pay / USDC\n\
wallet-rail-btc = Bitcoin Lightning (L402)\n\
wallet-rail-eth = Base / Arbitrum / Ethereum\n\
wallet-rail-mobile = پول موبایلی / PIX / UPI\n\
wallet-free-current = طرح فعلی (رایگان)\n\
wallet-free-switch = تغییر به رایگان\n\
wallet-mo-title = همگام‌سازی شخصی ماهانه (معادل ۹ دلار)\n\
wallet-mo-desc = همگام‌سازی رمزنگاری‌شده پیش‌نویس‌های آفلاین با نمایه وب شما.\n\
wallet-mo-active = طرح ماهانه فعال است\n\
wallet-mo-activate = فعال‌سازی ۹ دلار/ماه\n\
wallet-yr-title = همگام‌سازی شخصی سالانه (معادل ۹۰ دلار)\n\
wallet-yr-desc = ۲ ماه رایگان · همگام‌سازی رمزنگاری‌شده کامل همه دستگاه‌های شما.\n\
wallet-yr-active = طرح سالانه فعال است\n\
wallet-yr-activate = فعال‌سازی ۹۰ دلار/سال\n\
ledger-th-type = نوع\n\
ledger-th-amount = مبلغ\n\
ledger-th-cycle = دوره\n\
ledger-th-details = جزئیات\n\
ledger-th-date = تاریخ\n\
personas-title = نام‌های مستعار و شخصیت‌ها\n\
personas-sub = هر شخصیت کلید زیرفضای رمزنگاری‌شده و آواتار اختصاصی خود را زیر هویت ریشه دارد.\n\
persona-default-writer = نویسنده\n\
persona-use-btn = استفاده\n\
persona-edit-btn = ویرایش شخصیت و آواتار\n\
persona-display-ph = نام نمایشی\n\
persona-handle-ph = شناسه کاربری (@handle)\n\
persona-bio-ph = زندگی‌نامه\n\
persona-save-btn = ذخیره شخصیت\n\
persona-create-heading = ساخت شخصیت جدید\n\
persona-composer-label = ویرایشگر شخصیت\n\
persona-display-label = نام نمایشی شخصیت\n\
persona-handle-label = شناسه\n\
persona-bio-label = زندگی‌نامه\n\
persona-create-btn = ساخت شخصیت\n\
langs-quick-title = زبان‌های انتخاب سریع شخصی\n\
langs-quick-sub = برگزینید کدام یک از { $count } زبان پشتیبانی‌شده در منوی بالای صفحه و ویرایشگر نوشتار نمایش داده شوند. همه { $count } زبان در تنظیمات در دسترس‌اند.\n\
langs-pinned-ui-label = زبان‌های سنجاق‌شده رابط کاربری\n\
langs-pinned-input-label = زبان‌های سنجاق‌شده نوشتار\n\
langs-save-btn = ذخیره فهرست زبان‌های سریع\n\
activity-notif-title = اعلان‌های فعالیت، همکاری و فروش\n\
activity-notif-sub = تعیین کنید کدام رویدادهای شخصیت، دعوت‌ها و درآمدها اعلان بسازند.\n\
notif-earn-title = درآمد نویسنده از دسترسی پولی\n\
notif-earn-desc = اطلاع هنگام خرید آثار پولی شما توسط خواننده.\n\
notif-purch-title = خریدهای خواننده و رسیدها\n\
notif-purch-desc = رسید هنگام خرید آثار نویسندگان دیگر.\n\
notif-inv-title = دعوت‌های گروه و تغییر نقش‌ها\n\
notif-inv-desc = دعوت‌نامه‌ها و انتصاب مدیر.\n\
notif-ref-title = ثبت‌نام‌های معرفی‌شده\n\
notif-ref-desc = هشدار هنگام عضویت نویسنده جدید با پیوند دعوت شما.\n\
notif-collab-title = یادداشت‌های هم‌نویسندگان\n\
notif-collab-desc = ویرایش‌ها و پاسخ‌ها در آثار مشترک.\n\
notif-fork-title = اشاره‌ها و انشعاب‌ها\n\
notif-fork-desc = اطلاع هنگام انشعاب گرفتن از اجزای داستانی شما با ذکر نام.\n\
activity-notif-save-btn = ذخیره قواعد اعلان فعالیت\n\
profile-toast-persona-created = شخصیت ساخته شد\n\
profile-toast-persona-updated = شخصیت به‌روزرسانی شد\n\
profile-msg-img-size = تصویر باید ۲ مگابایت یا کوچک‌تر باشد.\n\
profile-toast-avatar-done = آواتار شخصیت پردازش شد\n\
profile-toast-group-created = گروه ساخته شد\n\
profile-toast-role-updated = نقش عضو به‌روزرسانی شد\n\
profile-toast-invite-copied = پیوند دعوت رونوشت شد\n\
profile-toast-plan-updated = طرح همگام‌سازی به‌روزرسانی شد\n\
profile-toast-langs-saved = زبان‌های سریع ذخیره شدند\n\
profile-toast-notif-saved = تنظیمات اعلان فعالیت ذخیره شد\n\
cms-all = All\n\
cms-on-hold = On Hold\n\
cms-ready = Ready\n\
cms-accepted = Accepted\n\
cms-proposed = Proposed\n\
cms-search-placeholder = Search ADRs...\n\
cms-sidebar-title = MADR 4.0.0 CMS\n\
cms-records-count-suffix = records\n\
cms-hide = Hide\n\
cms-show-explorer = Show Explorer\n\
cms-read-adr = Read ADR\n\
cms-new-madr = + New MADR 4.0\n\
cms-tooling-proposals = Tooling & Releases\n\
cms-inference-runtimes = Inference Runtimes\n\
cms-owner-tasks = Owner & Ops Tasks\n\
cms-connect-google-docs = Connect Google Docs\n\
cms-backup-drive = Backup Archive to Drive\n\
cms-backup-title = Back up all ExoNovel Docs to Google Drive\n\
cms-backup-dest-default = Destination: ExoNovel Docs/\n\
cms-backup-dest-prefix = Destination: ExoNovel Docs/ on\n\
cms-backup-fmt-gdoc = Google Docs (Editable)\n\
cms-backup-fmt-md = Markdown (.md)\n\
cms-backup-start = Start Backup\n\
cms-drive-synced-suffix = is synced in Google Drive.\n\
cms-open-drive-btn = Open in Google Docs / Drive ↗\n\
cms-select-adr-prompt = Select a record from the left explorer.\n\
cms-words-suffix = words\n\
cms-min-read-suffix = min read\n\
cms-trans-canonical = Canonical (EN)\n\
cms-trans-translated = Translated\n\
cms-trans-fallback-en = English Fallback\n\
cms-save-gdoc-btn = Save to Google Docs\n\
cms-save-md-btn = Save .md to Drive\n\
cms-edit-adr-btn = Edit in MADR CMS\n\
cms-deps-title = Underlying Tooling Dependencies & Blockers\n\
cms-deps-empty = No blocking tooling dependencies attached to this ADR.\n\
cms-deps-installed = installed\n\
cms-deps-latest = latest\n\
cms-deps-req = req\n\
cms-deps-constraint-ph = >=0.4.0\n\
cms-deps-cap-ph = Blocking capability...\n\
cms-deps-satisfied = Satisfied\n\
cms-deps-link-btn = Link Dependency\n\
cms-editor-title-edit = Edit MADR 4.0.0 Record\n\
cms-editor-title-new = Create New MADR 4.0.0 ADR\n\
cms-editor-context-label = MADR Editor\n\
cms-field-title = Title\n\
cms-field-rel-path = Relative Path (e.g. docs/adr/010-short.md)\n\
cms-field-status = Status\n\
cms-field-makers = Decision Makers\n\
cms-field-context = Context and Problem Statement\n\
cms-field-drivers = Decision Drivers\n\
cms-field-outcome = Decision Outcome\n\
cms-field-raw-md = Full Markdown (optional override)\n\
cms-save-adr-btn = Save ADR\n\
cms-status-opt-proposed = proposed\n\
cms-status-opt-on-hold = on-hold (awaiting tooling)\n\
cms-status-opt-ready = ready-to-build\n\
cms-status-opt-accepted = accepted\n\
cms-status-opt-deprecated = deprecated\n\
cms-status-opt-superseded = superseded\n\
cms-status-opt-rejected = rejected\n\
cms-on-this-page = On this page\n\
cms-tooling-catalog-title = Tooling Catalog & Release Scanner\n\
cms-tooling-catalog-sub = Deterministic crates.io version monitoring linked to architectural decision records.\n\
cms-run-scan = Run crates.io Scan\n\
cms-th-tool = Tool\n\
cms-th-installed = Installed\n\
cms-th-latest = Latest\n\
cms-th-purpose = Purpose\n\
cms-add-tool-heading = Track Another Underlying Crate / Tool\n\
cms-add-tool-key-ph = Key (e.g. reqwest)\n\
cms-add-tool-name-ph = Display Name\n\
cms-add-tool-pkg-ph = crates.io package\n\
cms-add-tool-ver-ph = Installed version\n\
cms-add-tool-purpose-ph = Why ExoNovel depends on it\n\
cms-add-tool-btn = Add Tool\n\
cms-ai-providers-title = AI Inference Providers & Active Models\n\
cms-ai-providers-sub = Configured local CLI runtime and verified active provider models available in this environment.\n\
cms-refresh-models = Refresh Live Models\n\
cms-ai-empty = No active inference providers configured in this environment.\n\
cms-model-deprecated = Deprecated\n\
cms-model-cooldown = Cooldown\n\
cms-model-active = Active\n\
cms-maturity-proposals-title = Maturity Proposals\n\
cms-maturity-proposals-sub = Generate upgrade recommendations for tracked dependencies and accept or dismiss proposals.\n\
cms-generate-proposal = Generate Proposal Note\n\
cms-proposals-empty = No proposal notes in this filter yet. Select a tool above and click Generate Proposal Note.\n\
cms-proposal-filter-all = All\n\
cms-proposal-filter-open = Open\n\
cms-proposal-filter-accepted = Accepted\n\
cms-proposal-filter-dismissed = Dismissed\n\
cms-proposal-status-prefix = Status:\n\
cms-proposal-accept = Accept Proposal\n\
cms-proposal-dismiss = Dismiss\n\
cms-proposal-reopen = Reopen\n\
cms-proposal-rationale = Diagnostics / Rationale:\n\
cms-owner-tasks-title = External Owner & Ops Checklist\n\
cms-owner-tasks-sub = Tasks requiring external consoles or production server configuration. Check a box when done to persist completion state in the database.\n\
cms-task-done = Done\n\
cms-task-pending = Pending\n\
cms-msg-redirecting-google = Redirecting to Google consent screen...\n\
cms-msg-saving-gdoc = Saving active ADR to Google Docs...\n\
cms-msg-saving-md = Backing up active ADR as .md to Google Drive...\n\
cms-msg-save-failed = Save failed.\n\
cms-toast-saved-drive = Saved to Google Docs / Drive\n\
cms-msg-backing-up-archive = Backing up full ExoNovel Docs & ADR archive to Google Drive (this may take a moment)...\n\
cms-msg-archive-failed = Archive backup failed.\n\
cms-toast-archive-backed-up = Archive backed up to Google Drive\n\
cms-toast-task-done = Task marked complete\n\
cms-toast-task-reopened = Task reopened\n\
cms-toast-task-failed = Failed to update task\n\
cms-msg-saving-adr = Saving MADR 4.0.0 record...\n\
cms-msg-missing-token = Missing session token.\n\
cms-toast-adr-saved = ADR saved to CMS\n\
cms-toast-dep-linked = Tooling dependency linked to ADR\n\
cms-msg-scanning-crates = Running deterministic crates.io release scan...\n\
cms-toast-scan-done = crates.io release catalog updated\n\
cms-msg-scan-failed = Scan failed.\n\
cms-msg-refreshing-models = Refreshing live /v1/models across configured inference runtimes...\n\
cms-toast-models-refreshed = Live provider models refreshed\n\
cms-msg-generating-proposal = Running active inference proposal analysis...\n\
cms-toast-proposal-generated = Maturity proposal note generated\n\
cms-toast-proposal-updated = Proposal status updated\n\
cms-toast-tool-added = Tool added to Maturity Catalog\n\
cms-toast-copied = Copied text to clipboard\n\
nav-group-account = حساب\n\
nav-group-workspace = فضای کار و تحویل\n\
nav-group-admin = مدیریت\n\
nav-group-writing = نوشتن و همکاری\n\
nav-group-commerce = صورت‌حساب و دسترسی خوانندگان\n\
nav-group-personalization = شخصی‌سازی\n\
split-resize-aria = تغییر اندازه نوار ناوبری\n\
groups-context-collab = بستر همکاری\n\
groups-context-readers = بستر خوانندگان\n\
groups-context-custom = گروه دلخواه\n\
groups-builtin-badge = پیش‌ساخته\n\
groups-auto-readers-hint = دعوت برای همکاری به‌طور خودکار عضویت در گروه خوانندگان را نیز اضافه می‌کند.\n\
groups-also-include-label = افزودن در این دعوت‌نامه:\n\
groups-invite-readers-btn = دعوت به خوانندگان\n\
notif-accept-btn = پذیرش\n\
notif-accepted-badge = پذیرفته شد\n\
scratchpad-title-ph = عنوان موقت یا سرنخ...\n\
scratchpad-body-ph = اینجا آزادانه بنویسید — ویرایش‌های شما به‌صورت زنده با Loro همگام می‌شوند...\n\
scratchpad-collab-chip = اعضا\n\
scratchpad-invite-note-ph = یک یادداشت کوتاه برای این دعوت بنویسید...\n\
scratchpad-send-invite-btn = دعوت\n\
scratchpad-invite-btn = دعوت\n\
scratchpad-invite-sent-toast = دعوت‌نامه چرک‌نویس ارسال شد\n\
scratchpad-readers-chk = خوانندگان\n\
scratchpad-collab-chk = هم‌نویسندگان\n\
scratchpad-collabs-toggle-aria = نمایش یا پنهان‌کردن پنل اعضا\n\
scratchpad-owner-title = مالک / مدیر\n\
scratchpad-invited-title = دعوت‌شده\n\
scratchpad-sync-active-aria = همگام‌سازی ویرایش‌های زنده\n\
scratchpad-sync-idle-aria = Loro همگام شد\n\
notif-invite-email-pref-title = دعوت‌نامه‌های همکاران و خوانندگان\n\
notif-invite-email-pref-desc = ارسال اعلان و ایمیل هنگام دعوت شرکت‌کنندگان.\n\
scratchpad-cancel-btn = لغو\n\
scratchpad-no-candidates = هنوز نویسنده دیگری برای دعوت وجود ندارد.\n\
scratchpad-status-invited = دعوت‌شده\n\
scratchpad-status-active = فعال\n\
scratchpad-status-owner = مالک\n\
scratchpad-in-collabs-badge = در فهرست همکاران\n\
scratchpad-create-work-btn = ایجاد اثر\n\
scratchpad-work-created-badge = اثر\n\
scratchpad-synced-label = Loro همگام شد\n\
scratchpad-syncing-label = در حال همگام‌سازی Loro...\n\
scratchpad-editing-suffix = در حال ویرایش است\n\
scratchpad-switcher-label = چرک‌نویس فعال\n\
works-shared-empty = هنوز هیچ اثر مشترکی ساخته نشده است.\n\
works-collab-count-suffix = همکار\n\
guides-header-sub = راهنماهای گام‌به‌گام برای نویسندگان دبیرستانی و دانشگاهی در ExoNovel.\n\
guides-group-start = شروع کار\n\
guides-group-chapters = فصل‌ها\n\
nav-collapse-sidebar = جمع کردن نوار ناوبری\n\
nav-expand-sidebar = نمایش نوار ناوبری\n\
status-away = دور از دسترس\n\
status-working = در حال کار\n\
status-writing = در حال نوشتن\n\
status-offline = آفلاین\n\
presence-section-title = وضعیت‌های حضور\n\
presence-show-profile = نمایش وضعیت من در نمایه\n\
presence-current-label = وضعیت فعلی\n\
presence-manage-label = فهرست وضعیت‌های سفارشی\n\
presence-add-ph = افزودن وضعیت (مثلاً طوفان فکری)...\n\
presence-add-btn = افزودن وضعیت\n\
presence-toast-saved = وضعیت به‌روزرسانی شد\n\
profile-email-label = ایمیل حساب\n\
profile-email-edit = ویرایش ایمیل\n\
profile-email-save = ذخیره ایمیل\n\
profile-email-ph = you@example.com\n\
profile-email-toast-saved = ایمیل به‌روزرسانی شد\n\
profile-email-unset = ایمیلی ثبت نشده\n\
profile-referred-as = با عنوان\n\
profile-copy-did-aria = رونوشت did:peer\n\
device-acct-switch-title = جابه‌جایی حساب در این دستگاه\n\
device-acct-active = وارد شده\n\
device-acct-forget = حذف حساب ذخیره‌شده از این دستگاه\n\
device-acct-switched = حساب تغییر کرد\n\
device-acct-forgotten = حساب ذخیره‌شده حذف شد\n\
device-acct-pending-did = کلید در انتظار\n\
scratchpad-create-btn = ایجاد\n\
scratchpad-members-chip = اعضا\n\
scratchpad-in-members-badge = عضو گروه\n\
persona-current-badge = فعلی\n\
profile-email-save-failed = به‌روزرسانی ایمیل ناموفق بود.\n\
scratchpad-invite-trigger = دعوت...\n\
scratchpad-readers-label = خوانندگان\n\
device-acct-add = افزودن حساب\n\
device-acct-switch-failed = جابه‌جایی حساب انجام نشد\n\
scratchpad-create-menu-aria = انتخاب قالب اثر برای ایجاد\n\
persona-menu-aria = شخصیت نویسندگی فعال\n\
persona-active-label = شخصیت فعال\n\
persona-manage-btn = مدیریت شخصیت‌ها...\n\
profile-email-sso-locked = مدیریت‌شده توسط ارائه‌دهنده ورود\n\
live-disconnected-aria = جریان زنده قطع شد — در حال اتصال مجدد\n\
live-idle-aria = متصل به جریان زنده (آماده‌باش)\n\
live-arriving-aria = به‌روزرسانی‌های زنده جامعه در حال دریافت است\n\
scratchpad-occupancy-aria = همکاران فعال در این سند\n\
scratchpad-editing-title = در حال ویرایش عنوان\n\
scratchpad-editing-body = در حال ویرایش متن\n\
scratchpad-joined-notice = به چرک‌نویس پیوست\n\
scratchpad-left-notice = چرک‌نویس را ترک کرد\n\
scratchpad-tenant-conflict = حساب هنگام همگام‌سازی تغییر کرد؛ برای تلاش دوباره بارگذاری کنید یا به حساب قبلی برگردید.\n\
scratchpad-joined-toast = به سند مشترک پیوستید\n\
scratchpad-invite-unavailable = باز کردن دعوت‌نامه سند ممکن نشد.\n\
profile-overview-invites-banner = هشدارهای همکاران و خوانندگان در انتظار پاسخ شما هستند\n\
profile-overview-invites-btn = مشاهده در گروه‌ها و دعوت‌نامه‌ها\n\
profile-incoming-title = هشدارهای دریافتی همکاران و خوانندگان\n\
profile-incoming-sub = برای نوشتن هم‌زمان در یک سند زنده یا دنبال‌کردن به‌عنوان خواننده دعوت‌نامه‌ها را بپذیرید.\n\
profile-incoming-empty = در حال حاضر هیچ هشدار همکاری یا خواننده‌ای وجود ندارد.\n\
profile-incoming-accept-btn = پذیرش و باز کردن\n\
profile-incoming-role-collaborator = همکار\n\
profile-incoming-role-reader = خواننده\n\
scratchpad-reading-prefix = در حال خواندن\n\
scratchpad-writing-with-prefix = نوشتن با\n\
scratchpad-readonly-badge = فقط خواندنی\n",
        _ => "\
nav-sign-in = Sign in\n\
nav-toggle-menu = Toggle navigation menu\n\
nav-privacy = Privacy Policy\n\
nav-terms = Terms of Service\n\
live-connection-title = Global Real-Time Stream Connection\n\
ui-lang-aria = App Output Language\n\
input-lang-aria = Writing Input Language\n\
notifications-aria = Notifications\n\
switch-persona = Switch Persona\n\
create-personas-prompt = Create Personas in your Profile\n\
default-persona-label = Default Persona\n\
active-badge = Active\n\
mark-all-read = Mark all read\n\
mark-read = Mark read\n\
no-notifications = No notifications yet.\n\
refresh-label = Refresh\n\
cancel-label = Cancel\n\
dismiss-label = Dismiss\n\
save-changes-short = Save\n\
confirm-label = Confirm\n\
copy-text-label = Copy Text\n\
pen-name-label = Pen name:\n\
pending-did-label = Pending did:peer\n\
workspace-desc = Your writing desk keeps everything you're working on close at hand—whether you're outlining your very first story for class, shaping characters with friends, or drafting poems on your own. Every character, timeline, scene, and comment you add stays credited to your pen name, so you can share ideas freely, learn together, and know your work always remains yours.\n\
btn-profile-billing = Profile, Personas & Billing\n\
btn-connected-apps = Connected Apps & Google Docs\n\
btn-open-cms = Open MADR Docs CMS\n\
workspace-key-label = Active Persona Workspace Key (did:peer)\n\
choose-image-btn = Choose Profile Photo\n\
persona-choose-avatar-btn = Choose Persona Photo\n\
desk-start-eyebrow = Start a New Project\n\
desk-start-title = What would you like to write today?\n\
desk-starter-novel-hint = Ready on your shelf: Story Outline · Character Cards · Chapter 1 Draft · World Timeline.\n\
desk-starter-article-hint = Ready on your shelf: Thesis Hook · Section Outline · Source Notes · Final Essay Draft.\n\
desk-starter-short-hint = Ready on your shelf: Opening Hook · Turning Point · Character Beat · Scene Draft.\n\
desk-starter-script-hint = Ready on your shelf: Scene Heading · Cast & Voices · Beat Sheet · Script Pages.\n\
desk-starter-poetry-hint = Ready on your shelf: Stanza Draft · Line Rhythm Notes · Collection Order · Author Dedication.\n\
desk-blocks-eyebrow = Story Building Blocks\n\
desk-blocks-title = Your Shelf of Story Pieces\n\
desk-block-chars-title = Characters\n\
desk-block-chars-desc = Keep track of heroes, rivals, sidekicks, and their backstories—even bring a friend's character into a scene with clear credit.\n\
desk-block-plots-title = Plots\n\
desk-block-plots-desc = Sketch turning points, chapter beats, and surprises so your story moves smoothly from beginning to ending.\n\
desk-block-timelines-title = Timelines\n\
desk-block-timelines-desc = Line up what happened first, next, and years before—helpful when writing mysteries, trilogies, or class projects together.\n\
desk-block-themes-title = Themes\n\
desk-block-themes-desc = Pin the big questions, moods, and motifs at the heart of your writing so every co-writer stays on the same page.\n\
desk-scratchpad-eyebrow = Scratchpad\n\
desk-scratchpad-label = Quick Idea Scratchpad\n\
desk-scratchpad-title = Jot Down a Quick Idea\n\
desk-note-title-label = Working title or prompt\n\
desk-note-title-ph = e.g. Rain over the library steps...\n\
desk-note-body-label = Opening lines or scene sketch\n\
desk-note-body-ph = Write a few sentences, test dialogue, or switch your writing language above...\n\
desk-note-keep-btn = Pin Idea on Desk\n\
desk-note-clear-btn = Clear\n\
desk-note-pinned-msg = Idea pinned on your desk for this session\n\
guides-eyebrow = Dear World · User Guides\n\
guides-sidebar-title = Getting Started\n\
guides-sidebar-sub = Step-by-step guides written for High School and University writers exploring collaborative storytelling on ExoNovel.\n\
guides-open-desk-btn = Go to Your Desk\n\
guides-signin-btn = Sign in to Start Writing\n\
guides-loading = Opening your Dear World guide...\n\
guides-empty = Select a guide chapter from the list to begin.\n\
toast-did-copied = did:peer ID copied\n\
toast-switched-persona = Switched persona\n\
oauth-connected-google = Google Drive & Docs connected successfully.\n\
theme-system-label = System theme\n\
theme-light-label = Light theme\n\
theme-dark-label = Dark theme\n\
fullscreen-enter-label = Enter fullscreen\n\
fullscreen-exit-label = Exit fullscreen\n\
fullscreen-unavailable = Fullscreen is unavailable in this browser or frame.\n\
role-admin = Admin\n\
role-moderator = Moderator\n\
role-user = User\n\
status-reader = Reader\n\
status-pending = Pending\n\
status-suspended = Suspended\n\
status-restricted = Restricted\n\
status-manager = Manager\n\
status-member = Member\n\
landing-eyebrow = ExoNovel · Web, Desktop & Mobile\n\
landing-title-row1 = Collaborative Creative Writing\n\
landing-title-row2 = Where Authors Own Their Work\n\
landing-title-row3 = ... by Design!\n\
landing-lead = ExoNovel is a collaborative creative writing and local-first publishing platform built for authors, co-writers, and literary teams. Draft novels, essays, short stories, screenplays, and poetry together while keeping cryptographic ownership of your manuscripts.\n\
landing-cta = Sign in to ExoNovel\n\
landing-cap-aria = Platform capabilities\n\
landing-prev-slide = Previous slide\n\
landing-next-slide = Next slide\n\
slide-1-tab = Your Writing, Your Rights\n\
slide-1-title = Create Together, But Remain the Owner of Each of Your Ideas\n\
slide-1-p1 = ExoNovel is a creative writing space where you can build stories on your own or team up with friends, co-writers, and writing groups in real time. Instead of losing track of who wrote what inside messy shared documents, every character profile, plot outline, timeline, theme, and scene remains clearly and securely credited to its creator, including the comments you make on the creations of others.\n\
slide-1-p2 = That means collaborating never costs you your work. You decide what remains private, what your group can edit together, and what other writers can borrow and remix into their own stories—with your entirely independent decentralized identity permanently attached to what you made.\n\
slide-2-tab = One Producer, Many Personas\n\
slide-2-title = One Identity, as Many Personas as You Want\n\
slide-2-p1 = Writing a sci-fi story with friends, sharing poetry under a pen name, and drafting nonfiction under your real name shouldn't force you to juggle three separate accounts. ExoNovel supports creating many Personas—each with its own display name/handle, bio, and avatar, operating also as a content proxy (meaning that you can publish as your Persona), and with its own access to your community of readers and collaborators, so that you can even chat as your Persona about your own work and the work of others. ExoNovel creators need not disclose their true identity to the world, but may do so if they wish—all under one entirely independent login.\n\
slide-2-p2 = Switch personas instantly to switch to another Persona workspace, with its own projects, group chats, or genres. Collaborators and readers see the exact Persona display name you chose for each space, while everything you write across all of your Persona spaces remains safely organized and permanently legitimately yours, thanks to your Identity's securely decentralized P2P ID.\n\
slide-3-tab = Write, Wherever You Are\n\
slide-3-title = Online and Offline, Sync All Your Devices\n\
slide-3-p1 = Create right in your browser whenever you're online, or continue writing without the web using our free Linux, macOS, Windows, Android, and iOS apps. Using our free apps can keep you in sync with your work from the web, and for a small monthly fee (or even a smaller annual fee), your online and local creations are always within reach, together in your one virtual writing home.\n\
slide-3-p2 = Start a scene on your phone on the go, polish a chapter on your laptop later, and manually sync your work, on demand, between offline devices and the web whenever you want—or activate our automatic sync so that every draft stays up to date across all your screens.\n\
slide-4-tab = Connect Your Way\n\
slide-4-title = Connect Your Tools, Keep Total Freedom\n\
slide-4-p1 = Your writing shouldn't be trapped inside a single platform. Sign in the way you prefer, write in the formats that fit your project, and link external cloud storage, tools, and workflows for backups, quick exports, publishing, cross-platform projects, or whatever else your creative process needs.\n\
slide-4-p2 = Everything in ExoNovel works together without locking you in. Add connections whenever they help, combine tools as your projects grow, and disconnect any service anytime while enjoying full access to your account, personas, and creations.\n\
landing-modes-title = On the Web, On Your Device, and Synced Together\n\
landing-modes-sub = Write for free in your web browser and in our native device apps. Collaborating with other writers syncs automatically across web and device for free—while keeping your own personal web and device shelves synced automatically is a small monthly or annual fee.\n\
mode-free-badge = Free Forever\n\
mode-free-title = On the Web & On Your Device\n\
mode-free-desc = Create, invite co-writers, and collaborate across web browsers and our free Linux, macOS, Windows, Android, and iOS apps—with free automatic collaboration sync between co-writers on web and device.\n\
mode-monthly-badge = Personal Sync\n\
mode-monthly-title = Personal Sync — $9 / month\n\
mode-monthly-desc = Keep your own personal drafts on the web and on your offline devices automatically synced with end-to-end encryption ($9/month local currency equivalent).\n\
mode-annual-badge = Annual Personal Sync\n\
mode-annual-title = Personal Sync — $90 / year\n\
mode-annual-desc = Full automatic sync between your own web profile and your personal devices ($7.50/month effective rate in local currency equivalent—two months free compared to monthly).\n\
landing-formats-title = Pick Your Format. Start Creating.\n\
landing-formats-sub = Whether you're writing a novel for fun, drafting a class essay, or scripting a short film, start with a clean layout built for the way you create.\n\
format-novel-title = Novels\n\
format-novel-desc = Build entire worlds from scratch. Organize characters, plot twists, and chapters in one place so big stories never get messy.\n\
format-article-title = Articles & Nonfiction\n\
format-article-desc = Turn ideas and research into sharp essays, blog posts, or school papers with clear outlines and neat sources.\n\
format-short-title = Short Stories\n\
format-short-desc = Nail the hook, the twist, and the ending—great for flash fiction, standalone stories, or your own story collection.\n\
format-screenplay-title = Screenplays & Scripts\n\
format-screenplay-desc = Write scenes and dialogue that look like real movie or video scripts, formatted cleanly as you type.\n\
format-poetry-title = Poetry\n\
format-poetry-desc = Shape rhythm, stanzas, and line breaks that stay right where you put them—from a single poem to a full book.\n\
signin-back-home = ← Back\n\
signin-title = Sign in to ExoNovel\n\
signin-subtitle = Authenticate to resolve your authoritative did:peer identity and open your workspace.\n\
signin-checking-session = Checking existing session...\n\
signin-invite-badge = Personal Invitation\n\
signin-invited-group = invited you to join this group on ExoNovel:\n\
signin-invited-platform = invited you to join ExoNovel.\n\
signin-create-heading = Create account\n\
signin-continue-heading = Continue to ExoNovel\n\
signin-or-email = or email\n\
signin-name-label = Name\n\
signin-email-label = Email\n\
signin-password-label = Password\n\
signin-authenticating = Authenticating...\n\
signin-create-btn = Create account\n\
signin-submit-btn = Sign in\n\
signin-have-account = Already have an account? Sign in\n\
signin-need-account = Need an account? Create one\n\
signin-auth-failed = Authentication failed.\n\
footer-brand-prefix = ExoNovel, from\n\
privacy-page-title = Privacy Policy — ExoNovel\n\
privacy-effective = Effective Date & Last Updated: November 24, 2026\n\
privacy-heading = ExoNovel Privacy Policy\n\
privacy-intro = ExoNovel (https://exonovel.exosystems.net) is a collaborative creative writing and local-first publishing platform operated by Exosystems (https://exosystems.net). This Privacy Policy describes how Exosystems collects, uses, stores, protects, and deletes personal data and Google user data when you use ExoNovel across the web application and companion client builds.\n\
privacy-s1-title = 1. Information We Collect\n\
privacy-s1-intro = We collect only the information needed to authenticate your account, operate your collaborative writing workspace, and deliver features you explicitly enable:\n\
privacy-s1-google-label = Google Sign-In Account Data (openid, email, profile): \n\
privacy-s1-google-body = When you sign in with Google, we receive your verified email address, email verification status, display name, given and family name, profile picture URL, locale, and Google provider account identifier.\n\
privacy-s1-drive-label = Optional Connected Google Drive Data: \n\
privacy-s1-drive-body = Primary sign-in never requests Google Drive permissions. Only if you explicitly connect Google Drive inside ExoNovel's Workspace or Preferences does ExoNovel request Google Drive authorization to list folders, create or rename backup folders, upload your exported Markdown documentation/manuscript archives or session transcripts, and restore or trash files you select inside the Drive Workspace.\n\
privacy-s1-profile-label = Other Sign-In & Author Profile Information: \n\
privacy-s1-profile-body = If you sign in with GitHub or email/password, or customize your workspace, we store your display name, pen name/handle, biography, website, location, preferred publication format, output and input language preferences, timezone, notification preferences, uploaded avatar images (processed server-side into 64px, 256px, and 1024px WebP/JPEG variants), and your cryptographic public key / did:peer identity.\n\
privacy-s1-works-label = Manuscripts & Collaboration Records: \n\
privacy-s1-works-body = Creative works, story bibles, personas, collaboration group memberships, referrals, and invitations that you choose to create or share inside ExoNovel.\n\
privacy-s1-sec-label = Security & Technical Diagnostics: \n\
privacy-s1-sec-body = Sign-in timestamps, IP address, browser User-Agent string, and application health/error logs used strictly to protect accounts against unauthorized access and keep the service reliable.\n\
privacy-s2-title = 2. Cookies & Browser Storage\n\
privacy-s2-body = ExoNovel uses strictly necessary HttpOnly authentication session cookies to maintain your signed-in session, and temporary browser session storage strictly to preserve pending collaboration invite codes across sign-in redirects. ExoNovel does not use third-party advertising cookies, behavioral tracking pixels, or cross-site ad networks.\n\
privacy-s3-title = 3. How We Use Your Information\n\
privacy-s3-li1 = Authenticate your session and resolve your authoritative did:peer identity across web, desktop, and mobile.\n\
privacy-s3-li2 = Display your chosen author persona, pen name, avatar, and language preferences (including right-to-left layout preferences).\n\
privacy-s3-li3 = Operate collaborative story groups, contributor attribution, and group/referral invitations you initiate.\n\
privacy-s3-li4 = Execute user-initiated backups or exports to your connected Google Drive workspace when you explicitly trigger them.\n\
privacy-s3-li5 = Deliver transactional, security, and notification emails you enable (sent from notes@exosystems.net, noreply@exosystems.net, or support@exosystems.net).\n\
privacy-s3-li6 = Prevent fraud, abuse, unauthorized access, and violations of our Terms of Service.\n\
privacy-s4-title = 4. Google API Services User Data Policy (Limited Use) & AI / Content Restrictions\n\
privacy-s4-intro = ExoNovel's use and transfer to any other app of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements.\n\
privacy-s4-li1-label = No Advertising or Data Brokerage: \n\
privacy-s4-li1-body = We never sell, rent, or transfer Google user data or your writing content to data brokers, advertisers, or third-party marketing platforms.\n\
privacy-s4-li2-label = No Generalized AI Model Training: \n\
privacy-s4-li2-body = ExoNovel does not use Google user data, Google Drive files, or your private manuscripts to train generalized artificial intelligence or machine learning models.\n\
privacy-s4-li3-label = No Image Generation & Zero Tolerance for AI NCII: \n\
privacy-s4-li3-body = ExoNovel is a text-based writing and publishing platform. It does not generate images, video, or audio, and strictly prohibits using ExoNovel or any connected Google APIs for AI-generated Non-Consensual Intimate Imagery (AI NCII).\n\
privacy-s4-li4-label = Human Access Restrictions: \n\
privacy-s4-li4-body = Exosystems personnel do not read your private Google Drive files or private manuscripts unless (a) you explicitly grant consent for support debugging, (b) it is necessary for security or abuse investigation, or (c) it is required to comply with applicable law.\n\
privacy-s5-title = 5. Data Storage, Security & Cryptographic Protection\n\
privacy-s5-body = All traffic to ExoNovel is encrypted in transit using HTTPS/TLS. Hosted web records and account state are stored in managed PostgreSQL databases and managed authentication services on enterprise cloud infrastructure, alongside transactional email delivery. When optional Connected External App offline tokens are stored server-side, they are envelope-encrypted via dedicated key management encryption and isolated from primary login credentials. On device-native installations using peer-to-peer Willow and iroh relay synchronization, payloads are end-to-end encrypted on your device so relay servers remain cryptographically blind to relayed content.\n\
privacy-s6-title = 6. How to Revoke Access, Export & Delete Your Data\n\
privacy-s6-li1-label = Disconnect & Revoke Google Access Anytime: \n\
privacy-s6-li1-body = You can disconnect Google Drive or other optional Connected Apps inside ExoNovel Preferences -> Connected Apps (which revokes active tokens directly through https://oauth2.googleapis.com/revoke without closing your primary ExoNovel account), or revoke access anytime in your Google Account Permissions at https://myaccount.google.com/permissions.\n\
privacy-s6-li2-label = Export & Account Deletion Requests: \n\
privacy-s6-li2-body = You may request a complete export or permanent deletion of your ExoNovel account, Google OAuth profile metadata, personas, avatar assets, and hosted workspace records by emailing support@exosystems.net or exonomyapp@gmail.com. Verified deletion requests are completed within 30 days and remove active personal data from our hosted database and OAuth token store.\n\
privacy-s7-title = 7. Data Retention, Children's Privacy & Policy Updates\n\
privacy-s7-body = We retain personal account data only as long as your account remains active or as necessary to fulfill security, billing, or legal obligations. ExoNovel is not directed to children under 13 (or under 16 where required by applicable regional data protection law), and we do not knowingly collect personal data from minors below the applicable age threshold. If we make material changes to this Privacy Policy, we will update the Effective Date above and notify active account holders where appropriate.\n\
privacy-s8-title = 8. Contact Information\n\
privacy-s8-body = For privacy questions, Google user data inquiries, or deletion requests, contact Exosystems Support at support@exosystems.net or exonomyapp@gmail.com.\n\
terms-page-title = Terms of Service — ExoNovel\n\
terms-effective = Effective Date & Last Updated: November 24, 2026\n\
terms-heading = ExoNovel Terms of Service\n\
terms-intro = By accessing or using ExoNovel (https://exonovel.exosystems.net), operated by Exosystems (https://exosystems.net), you agree to be bound by these Terms of Service and our Privacy Policy (/privacy).\n\
terms-s1-title = 1. Ownership of Your Creative Works\n\
terms-s1-body = You retain full ownership and copyright of all manuscripts, stories, characters, worldbuilding notes, scripts, poetry, annotations, and creative assets you write or publish on ExoNovel. You grant ExoNovel only the limited technical license necessary to store, render, synchronize, back up (when directed by you), and transmit your content according to your workspace and collaboration preferences.\n\
terms-s2-title = 2. Accounts, Keys & Acceptable Use\n\
terms-s2-body = You are responsible for safeguarding your login credentials and sovereign did:peer device keys. You must be at least 13 years old (or the minimum legal age in your jurisdiction) to create an account. You agree not to interfere with platform security, attempt unauthorized access to other users' workspaces, distribute malware, or send automated spam.\n\
terms-s3-title = 3. Prohibited Content & Google APIs Terms of Service Compliance\n\
terms-s3-intro = ExoNovel is a text-focused collaborative creative writing platform and does not provide image, video, or audio generation tools. ExoNovel strictly complies with the Google APIs Terms of Service and enforces zero tolerance for harmful or unlawful content:\n\
terms-s3-li1-label = Strict Prohibition on AI NCII: \n\
terms-s3-li1-body = You may not use ExoNovel or any connected Google APIs (including Google Sign-In or Google Drive integrations) to create, host, upload, synchronize, distribute, or facilitate AI-generated Non-Consensual Intimate Imagery (AI NCII), non-consensual sexualized depictions, or deepfakes.\n\
terms-s3-li2-label = Unlawful & Abusive Material: \n\
terms-s3-li2-body = Child sexual abuse material (CSAM), non-consensual intimate imagery, harassment, hate incitement, and copyright infringement are strictly prohibited and result in immediate account suspension and termination.\n\
terms-s4-title = 4. Connected External Apps (Google Drive & Third-Party Services)\n\
terms-s4-body = Optional integrations such as Google Drive backup are activated only upon your explicit authorization and may be disconnected or revoked at any time in ExoNovel Preferences -> Connected Apps or via your third-party provider's account security page. Your use of third-party services remains subject to their respective terms.\n\
terms-s5-title = 5. Service Availability, Sync Plans & Contact\n\
terms-s5-body = ExoNovel provides hosted web collaboration, local-first device storage, and optional personal device sync plans. Features are provided on an 'as available' basis as the platform evolves. For legal, safety, billing, or support inquiries, contact support@exosystems.net or exonomyapp@gmail.com.\n\
preferences-subtitle = Account, language, sync overview, and notification delivery preferences (purchases, paywalls, and plans live in Profile).\n\
preferences-nav-aria = Preferences sections\n\
sec-account = Account & Sovereign Identity\n\
sec-connected-apps = Connected Apps & Google Docs\n\
sec-appearance-langs = Languages ({ $count })\n\
sec-sync-storage = Web, Device & Collaboration Sync\n\
sec-notifications = Notification Channels\n\
sec-admin-allowlist = Docs Allowlist & Accounts\n\
account-title = Account & Sovereign Identity\n\
save-account-btn = Save Account Preferences\n\
upload-avatar-label = Upload Profile Photo (64px / 256px / 1024px WebP)\n\
root-identity-label = Root Identity (did:peer)\n\
display-name-label = Display Name\n\
pen-name-field-label = Default Pen Name\n\
website-label = Website\n\
location-label = Location & Timezone\n\
preferred-format-label = Preferred Writing Format\n\
timezone-label = Timezone\n\
author-bio-label = Author Bio\n\
format-opt-novel = Novels\n\
format-opt-article = Articles & Nonfiction\n\
format-opt-short = Short Stories\n\
format-opt-screenplay = Screenplays\n\
format-opt-poetry = Poetry\n\
appearance-title = Dual Language Architecture ({ $count } Languages)\n\
appearance-desc = App Language controls menus, navigation, and layout direction (automatic right-to-left for Arabic, Hebrew, and Persian). Writing Input controls composers independently and saves directly to your account.\n\
offline-packs-title = Decentralized Offline Language Packs\n\
offline-packs-desc = ExoNovel device installs download any selected language pack directly from ExoNovel's public read-only Willow namespace:\n\
save-theme-lang-btn = Save Language Preferences\n\
sync-title = Writing on Web, on Device & Collaboration Sync\n\
sync-sub = Use ExoNovel for free in your browser and free offline on your devices. Team collaboration sync between writers is free across both.\n\
sync-m1-title = On the Web (Free)\n\
sync-m1-desc = Cloud workspace accessible from any browser with live collaboration across writers and groups.\n\
sync-m2-title = On Your Device (Free)\n\
sync-m2-desc = Offline-first storage on Windows, macOS, Linux, Android, and iOS—write anywhere and keep full local control of your library.\n\
sync-m3-title = Sync Your Own Devices ($9/mo · $90/yr)\n\
sync-m3-desc = End-to-end encrypted sync keeping your own offline device drafts continuously aligned with your own web profile.\n\
sync-collab-title = Collaborating With Other Writers Is Free Everywhere\n\
sync-collab-desc = Whenever you add collaborators, sync between collaborators happens automatically so you can share your work and collaborate—no matter whether one writer is in a browser and another is on a desktop or phone app. Only syncing your own device content with your own web profile carries a fee.\n\
sync-zk-title = Zero-Knowledge Cryptographic Privacy\n\
sync-zk-desc = Device-synced drafts and shared payloads are end-to-end encrypted by the sender before passing through ExoNovel's relay infrastructure.\n\
sync-manage-in-profile = View Sync Plans in Profile →\n\
notif-channels-title = Multi-Platform Delivery Channels\n\
notif-email-prefix = Transactional Email Service (notes@exosystems.net)\n\
notif-email-active = · Email Delivery Active\n\
notif-email-unset = · Transactional email credentials not configured\n\
notif-send-test = Send Test Notification & Email\n\
notif-in-app-title = In-App Live Feed & Bell\n\
notif-in-app-desc = Instant delivery over the persistent real-time stream.\n\
notif-web-push-title = Web Browser Notifications\n\
notif-web-push-desc = Native OS banner via browser Notification API.\n\
notif-native-push-title = Native Push Devices (Android UnifiedPush + FCM, iOS/macOS APNs, Windows WNS, Linux)\n\
notif-email-title = Transactional Email (Notes from ExoNovel)\n\
notif-digest-label = Email Digest Frequency\n\
notif-digest-instant = Instant Email\n\
notif-digest-daily = Daily Digest\n\
notif-digest-off = Email Disabled\n\
notif-security-title = Security & Sign-In Alerts\n\
notif-security-desc = Alert when your sovereign identity authenticates on a new device.\n\
notif-maturity-title = Maturity Scanner Release Alerts\n\
notif-maturity-desc = Notify when tracked dependencies ship new versions.\n\
notif-save-btn = Save Channel Preferences\n\
devices-title = Registered Device Push Endpoints (AOTA)\n\
devices-sub = Register any native or web push transport including UnifiedPush (de-Googled Android/Linux), FCM (Google Play Android), APNs (iOS/macOS), or WNS (Windows).\n\
device-platform-label = Platform\n\
device-transport-label = Push Transport\n\
device-label-field = Device Label\n\
device-token-label = Endpoint URL or Device Token\n\
device-token-ph = https://push.example.org/... or FCM/APNs token\n\
device-register-btn = Register Push Endpoint\n\
device-th-label = Label\n\
device-th-platform = Platform\n\
device-th-transport = Transport\n\
device-th-last-seen = Last Seen\n\
device-plat-android = Android\n\
device-plat-ios = iOS\n\
device-plat-linux = Linux\n\
device-plat-macos = macOS\n\
device-plat-windows = Windows\n\
device-plat-web = Web Browser\n\
device-tr-unifiedpush = UnifiedPush (Open Standard)\n\
device-tr-fcm = FCM (Firebase Cloud Messaging)\n\
device-tr-apns = APNs (Apple Push Notification service)\n\
device-tr-wns = WNS (Windows Push Notification Services)\n\
device-tr-webpush = Web Push (VAPID)\n\
admin-allowlist-title = Documentation Access Allowlist\n\
admin-allowlist-sub = Controls who can view ExoNovel's MADR 4.0.0 CMS and at which tier. Click any did:peer below to populate.\n\
admin-grant-ph = did:peer:4z... or email\n\
admin-note-ph = Note\n\
admin-save-access-btn = Save Access\n\
admin-th-user = User\n\
admin-th-email = Email\n\
admin-th-status = Status\n\
admin-th-actions = Actions\n\
admin-remove-btn = Remove\n\
admin-owner-badge = Owner\n\
admin-accounts-title = Registered Accounts & Roles\n\
admin-th-role = Role\n\
admin-th-did-populate = did:peer (click to populate)\n\
admin-th-provider = Provider\n\
admin-display-name-ph = Display Name\n\
admin-pen-name-ph = Pen Name\n\
admin-save-account-btn = Save Account Changes\n\
preferences-msg-avatar-size = Avatar file must be 2 MB or smaller.\n\
preferences-msg-avatar-processing = Processing avatar derivatives...\n\
preferences-msg-avatar-saved = Avatar saved.\n\
preferences-msg-saved = Preferences saved.\n\
preferences-toast-saved = Preferences saved\n\
preferences-toast-notif-saved = Notification channels updated\n\
preferences-toast-device-reg = Push device registered\n\
preferences-toast-test-sent = Test notification & email dispatched\n\
preferences-msg-allowlist-updated = Allowlist updated.\n\
preferences-toast-tier-updated = Allowlist tier updated\n\
preferences-toast-entry-removed = Allowlist entry removed\n\
preferences-msg-account-updated = Account updated.\n\
preferences-toast-perm = Browser notification permission:\n\
connected-apps-title = Connected Apps & Google Docs\n\
connected-apps-desc = Primary sign-in uses minimal identity scopes only (openid, email, profile). Connect Google Drive & Google Docs separately here to create, preview, and back up your Markdown manuscripts and ADRs into Google Docs or .md files.\n\
google-drive-docs-title = Google Drive & Google Docs\n\
connect-google-btn = Connect Google Drive & Docs\n\
reconnect-google-btn = Reconnect Google\n\
disconnect-revoke-btn = Disconnect & Revoke\n\
status-connected = Connected\n\
status-not-connected = Not Connected\n\
status-revoked = Revoked\n\
conn-primary-signin-title = Primary Sign-In Methods (Identity Only)\n\
conn-loading-accounts = Loading linked accounts...\n\
conn-session-auth = Authenticated with session credentials.\n\
conn-signin-linked = Sign-in Linked\n\
conn-scopes-prefix = Scopes:\n\
conn-auth-acct-fallback = Authorized Google account\n\
conn-drive-optional-desc = Optional per-file authorization (drive.file) to create Google Docs, save .md backups, and browse ExoNovel Docs.\n\
conn-revoke-confirm-msg = Revoke ExoNovel's Google Drive & Docs OAuth tokens? This disconnects Drive backups without affecting your main ExoNovel sign-in.\n\
conn-revoke-confirm-btn = Confirm Revoke\n\
conn-redirect-configured = OAuth Redirect URI (Configured with Provider)\n\
conn-redirect-missing = Server Google OAuth Credentials Required\n\
conn-copy-uri-btn = Copy URI\n\
conn-toast-uri-copied = Redirect URI copied\n\
drive-ws-title = Google Docs & Drive Workspace\n\
drive-ws-sub = Create native editable Google Docs from Markdown, browse ExoNovel folders, preview docs as Markdown, or manage Trash.\n\
drive-new-doc-btn = + New Google Doc\n\
drive-new-folder-btn = + New Folder\n\
drive-viewing-trash = Viewing Trash\n\
drive-trash-btn = Trash\n\
drive-refresh-files = Refresh Files\n\
drive-ready-suffix = is ready in Google Docs.\n\
drive-open-gdocs = Open in Google Docs ↗\n\
drive-new-folder-ph = New folder name...\n\
drive-create-folder-btn = Create Folder\n\
drive-doc-title-label = Document Title\n\
drive-doc-title-ph = Chapter 1 — Outline\n\
drive-target-fmt-label = Target Format\n\
drive-fmt-gdoc = Google Doc (Native Editable)\n\
drive-fmt-md = Markdown (.md)\n\
drive-md-content-label = Markdown Content\n\
drive-md-content-ph = # Title — Write your scene or notes in Markdown...\n\
drive-save-btn = Save to Google Docs / Drive\n\
drive-my-drive-root = My Drive\n\
drive-search-ph = Search Drive files...\n\
drive-search-btn = Search\n\
drive-loading-files = Loading files from Google Drive...\n\
drive-th-name = Name\n\
drive-th-type = Type\n\
drive-th-modified = Modified\n\
drive-th-actions = Actions\n\
drive-mime-folder = Folder\n\
drive-mime-gdoc = Google Doc\n\
drive-mime-gsheet = Google Sheet\n\
drive-mime-gslides = Google Slides\n\
drive-mime-md = Markdown (.md)\n\
drive-mime-txt = Text\n\
drive-mime-file = File\n\
drive-save-inline = Save\n\
drive-open-doc-btn = Open Doc ↗\n\
drive-open-btn = Open ↗\n\
drive-preview-btn = Preview\n\
drive-rename-btn = Rename\n\
drive-restore-btn = Restore\n\
drive-delete-forever-btn = Delete Forever\n\
drive-trash-item-btn = Trash\n\
drive-confirm-perm-delete = Confirm permanent delete?\n\
drive-empty-files = No files found in this view. Click '+ New Google Doc' or save ADRs from Admin Services.\n\
drive-close-preview = Close Preview\n\
drive-toast-doc-copied = Document content copied\n\
conn-msg-list-err = Unable to list Google Drive & Docs files.\n\
conn-msg-load-err = Unable to load connected apps.\n\
conn-msg-revoking = Disconnecting and revoking Google tokens...\n\
conn-msg-revoked = Google Drive & Docs disconnected and OAuth tokens revoked.\n\
conn-toast-revoked = Google Drive & Docs revoked\n\
conn-msg-revoke-err = Failed to revoke Google authorization.\n\
conn-msg-creating-folder = Creating folder...\n\
conn-toast-folder-created = Folder created in Google Drive\n\
conn-msg-folder-err = Folder create failed.\n\
conn-msg-doc-required = Enter both a title and Markdown content.\n\
conn-msg-converting-gdoc = Converting Markdown to native Google Doc...\n\
conn-msg-uploading-md = Uploading Markdown file to Google Drive...\n\
conn-toast-doc-saved = Document saved to Google Docs / Drive\n\
conn-msg-preview-err = Preview failed.\n\
conn-toast-item-updated = Drive item updated\n\
conn-msg-action-err = Action failed.\n\
tab-overview = Overview\n\
tab-works = Works\n\
tab-groups = Groups & Invites\n\
tab-wallet = Wallet\n\
tab-paywalls = Paywalls\n\
tab-plans = Plans\n\
tab-personas = Personas\n\
tab-langs-alerts = Languages & Notifications\n\
profile-tabs-aria = Profile sections\n\
profile-overview-title = Public Creator Identity Overview\n\
profile-overview-desc = Your sovereign root identity anchors your works, personas, group invitations, paywall payouts, and reader purchases.\n\
active-persona-label = Active persona\n\
profile-sync-plan-label = Personal sync plan:\n\
personas-label = Personas\n\
groups-label = Groups\n\
referrals-label = Referrals\n\
profile-referred-by = Referred to ExoNovel by:\n\
profile-personas-unit = workspace keys\n\
profile-groups-unit = collaborative groups\n\
profile-referrals-unit = joined writers\n\
works-title = Authored & Forked Works\n\
works-desc = Every manuscript stores collaborative Loro CRDT edits alongside Willow Meadowcap capability paths anchored to your active persona.\n\
works-novels-title = Novels & Serials\n\
works-novels-desc = Chapters and scenes saved with free public or paid reader tiers configured in Paywalls.\n\
works-scripts-title = Screenplays & Poetry\n\
works-scripts-desc = Multi-language input composer ({ $count } languages + RTL) with live collaborative cursors.\n\
groups-title = Groups & Managers\n\
groups-composer-label = Group Composer\n\
groups-name-label = Group Name\n\
groups-name-ph = e.g. Anthology Editors\n\
groups-desc-label = Description\n\
groups-desc-ph = What this group collaborates on\n\
groups-create-btn = Create Group\n\
groups-invite-btn = Invite to Group\n\
groups-set-member-btn = Set as Member\n\
groups-assign-mgr-btn = Assign Manager\n\
invites-title = Invites & Referrals\n\
invites-sub = Invite writers and track joined referrals.\n\
invites-create-btn = Create Invite Link\n\
invites-th-scope = Invite Scope\n\
invites-th-link = Invite Link\n\
invites-th-uses = Uses\n\
invites-th-created = Created\n\
invites-scope-general = General ExoNovel Invite\n\
wallet-tab-title = Connected Wallets & Payment Rails\n\
wallet-tab-sub = Choose how you receive reader payments and pay for personal device sync plans across all supported local currency, card, and crypto rails.\n\
wallet-selected-rail-title = Active Settlement Rail\n\
wallet-selected-rail-desc = Used when activating personal sync plans or receiving writer payouts.\n\
wallet-card-desc = Cards, Apple Pay, Google Pay, and local regional currency settlements.\n\
wallet-solana-desc = Sub-second stablecoin creator payouts and instant reader unlocks.\n\
wallet-btc-desc = Low-fee Lightning invoices for global micro-unlocks and subscriptions.\n\
ledger-wallet-title = Wallet Transactions & Receipts\n\
ledger-wallet-sub = Complete record of writer earnings, reader unlock receipts, and sync plan charges.\n\
paywalls-title = Author Paywalls & Reader Access\n\
paywalls-sub = Decide which stories, chapters, or reusable worldbuilding blocks stay free for everyone and which unlock for paying readers—with automatic attribution splits for collaborators.\n\
paywalls-free-tier-title = Free Public Chapters\n\
paywalls-free-tier-desc = Keep opening chapters or whole books open to all readers so newcomers can discover your writing.\n\
paywalls-unlock-title = Per-Story & Chapter Paywalls\n\
paywalls-unlock-desc = Set direct reader unlock prices in your preferred currency across cards, mobile money, and crypto wallets.\n\
paywalls-splits-title = Collaborator Attribution Splits\n\
paywalls-splits-desc = When you co-write in a group, paywall revenue traces cleanly to each credited creator.\n\
paywalls-ledger-title = Reader Unlocks & Paywall Activity\n\
paywalls-ledger-sub = Works you unlocked as a reader and paid reader unlocks across your own paywalled stories.\n\
paywalls-empty = No paywall sales or reader unlock receipts recorded yet.\n\
plans-title = Writing Access & Personal Device Sync Plans\n\
plans-sub = Writing on the web is free, writing on your own devices is free, and team collaboration sync between writers is always free—even when one writer is on the web and another works offline on a device. A paid plan is only for keeping your own offline device drafts synced with your own web profile.\n\
plans-payment-rail-note = Selected Payment Rail\n\
plans-change-wallet-btn = Configure in Wallet →\n\
plans-free-title = Web, Device & Collaboration (Free)\n\
plans-free-desc = Free writing on the web, free local writing on your devices, and free collaboration sync between you and your writing team.\n\
wallet-peer-prefix = ExoNovel Service Recipient Peer:\n\
wallet-currency-label = Local Currency\n\
wallet-rail-label = Default Payment Rail (AOTA)\n\
wallet-cur-usd = USD ($9/mo · $90/yr)\n\
wallet-cur-eur = EUR (€9/mo · €90/yr)\n\
wallet-cur-gbp = GBP (£7/mo · £70/yr)\n\
wallet-cur-pln = PLN (36 zł/mo · 360 zł/yr)\n\
wallet-cur-ngn = NGN (₦13,500/mo · ₦135,000/yr)\n\
wallet-cur-kes = KES (KSh 1,200/mo · KSh 12,000/yr)\n\
wallet-cur-inr = INR (₹750/mo · ₹7,500/yr)\n\
wallet-cur-brl = BRL (R$45/mo · R$450/yr)\n\
wallet-rail-card = Card / Local Currency Gateway\n\
wallet-rail-solana = Solana Pay / USDC\n\
wallet-rail-btc = Bitcoin Lightning (L402)\n\
wallet-rail-eth = Base / Arbitrum / Ethereum\n\
wallet-rail-mobile = Mobile Money / PIX / UPI\n\
wallet-free-current = Current Plan (Free)\n\
wallet-free-switch = Switch to Free\n\
wallet-mo-title = Personal Sync Monthly ($9/mo eq.)\n\
wallet-mo-desc = Encrypted sync connecting your own offline device drafts with your own web profile.\n\
wallet-mo-active = Active Monthly\n\
wallet-mo-activate = Activate $9/month\n\
wallet-yr-title = Personal Sync Annual ($90/yr eq.)\n\
wallet-yr-desc = 2 months free · full encrypted sync between your own devices and your own web profile.\n\
wallet-yr-active = Active Annual\n\
wallet-yr-activate = Activate $90/year\n\
ledger-th-type = Type\n\
ledger-th-amount = Amount\n\
ledger-th-cycle = Cycle\n\
ledger-th-details = Details\n\
ledger-th-date = Date\n\
personas-title = Pen Names & Personas\n\
personas-sub = Each persona carries its own cryptographic subspace key and avatar while rolling up to your root identity.\n\
persona-default-writer = Writer\n\
persona-use-btn = Use\n\
persona-edit-btn = Edit Persona & Avatar\n\
persona-display-ph = Display name\n\
persona-handle-ph = Handle\n\
persona-bio-ph = Bio\n\
persona-save-btn = Save Persona\n\
persona-create-heading = Create New Persona\n\
persona-composer-label = Persona Composer\n\
persona-display-label = Persona Display Name\n\
persona-handle-label = Handle\n\
persona-bio-label = Bio\n\
persona-create-btn = Create Persona\n\
langs-quick-title = Personal Quick-Switch Languages\n\
langs-quick-sub = Choose which of the { $count } supported languages appear in your compact top-bar UI switcher and your writing composer Input switcher. All { $count } remain available in Preferences.\n\
langs-pinned-ui-label = Pinned Output UI Languages\n\
langs-pinned-input-label = Pinned Composer Input Languages\n\
langs-save-btn = Save Quick-Switch Language Lists\n\
activity-notif-title = Activity, Collaboration & Commercial Notifications\n\
activity-notif-sub = Choose which persona activity, group invitations, paywall earnings, and reader purchases generate notifications.\n\
notif-earn-title = Author Paywall Earnings\n\
notif-earn-desc = Notify when a reader unlocks your paid works.\n\
notif-purch-title = Reader Purchases & Receipts\n\
notif-purch-desc = Receipts when you purchase works or unlock paywalls from other authors.\n\
notif-inv-title = Group Invitations & Role Changes\n\
notif-inv-desc = Invites and Manager assignments.\n\
notif-ref-title = Referral Signups\n\
notif-ref-desc = Alerts when a writer joins via your personal invite link.\n\
notif-collab-title = Co-Author & Collaborator Notes\n\
notif-collab-desc = Inline edits and replies on shared works.\n\
notif-fork-title = Mentions & Forks\n\
notif-fork-desc = Alerts when your building blocks are forked with attribution.\n\
activity-notif-save-btn = Save Activity Notification Rules\n\
profile-toast-persona-created = Persona created\n\
profile-toast-persona-updated = Persona updated\n\
profile-msg-img-size = Image must be 2 MB or smaller.\n\
profile-toast-avatar-done = Persona avatar processed\n\
profile-toast-group-created = Group created\n\
profile-toast-role-updated = Member role updated\n\
profile-toast-invite-copied = Invite link copied\n\
profile-toast-plan-updated = Sync plan updated\n\
profile-toast-langs-saved = Language quick-switchers saved\n\
profile-toast-notif-saved = Activity notification preferences saved\n\
cms-all = All\n\
cms-on-hold = On Hold\n\
cms-ready = Ready\n\
cms-accepted = Accepted\n\
cms-proposed = Proposed\n\
cms-search-placeholder = Search ADRs...\n\
cms-sidebar-title = MADR 4.0.0 CMS\n\
cms-records-count-suffix = records\n\
cms-hide = Hide\n\
cms-show-explorer = Show Explorer\n\
cms-read-adr = Read ADR\n\
cms-new-madr = + New MADR 4.0\n\
cms-tooling-proposals = Tooling & Releases\n\
cms-inference-runtimes = Inference Runtimes\n\
cms-owner-tasks = Owner & Ops Tasks\n\
cms-connect-google-docs = Connect Google Docs\n\
cms-backup-drive = Backup Archive to Drive\n\
cms-backup-title = Back up all ExoNovel Docs to Google Drive\n\
cms-backup-dest-default = Destination: ExoNovel Docs/\n\
cms-backup-dest-prefix = Destination: ExoNovel Docs/ on\n\
cms-backup-fmt-gdoc = Google Docs (Editable)\n\
cms-backup-fmt-md = Markdown (.md)\n\
cms-backup-start = Start Backup\n\
cms-drive-synced-suffix = is synced in Google Drive.\n\
cms-open-drive-btn = Open in Google Docs / Drive ↗\n\
cms-select-adr-prompt = Select a record from the left explorer.\n\
cms-words-suffix = words\n\
cms-min-read-suffix = min read\n\
cms-trans-canonical = Canonical (EN)\n\
cms-trans-translated = Translated\n\
cms-trans-fallback-en = English Fallback\n\
cms-save-gdoc-btn = Save to Google Docs\n\
cms-save-md-btn = Save .md to Drive\n\
cms-edit-adr-btn = Edit in MADR CMS\n\
cms-deps-title = Underlying Tooling Dependencies & Blockers\n\
cms-deps-empty = No blocking tooling dependencies attached to this ADR.\n\
cms-deps-installed = installed\n\
cms-deps-latest = latest\n\
cms-deps-req = req\n\
cms-deps-constraint-ph = >=0.4.0\n\
cms-deps-cap-ph = Blocking capability...\n\
cms-deps-satisfied = Satisfied\n\
cms-deps-link-btn = Link Dependency\n\
cms-editor-title-edit = Edit MADR 4.0.0 Record\n\
cms-editor-title-new = Create New MADR 4.0.0 ADR\n\
cms-editor-context-label = MADR Editor\n\
cms-field-title = Title\n\
cms-field-rel-path = Relative Path (e.g. docs/adr/010-short.md)\n\
cms-field-status = Status\n\
cms-field-makers = Decision Makers\n\
cms-field-context = Context and Problem Statement\n\
cms-field-drivers = Decision Drivers\n\
cms-field-outcome = Decision Outcome\n\
cms-field-raw-md = Full Markdown (optional override)\n\
cms-save-adr-btn = Save ADR\n\
cms-status-opt-proposed = proposed\n\
cms-status-opt-on-hold = on-hold (awaiting tooling)\n\
cms-status-opt-ready = ready-to-build\n\
cms-status-opt-accepted = accepted\n\
cms-status-opt-deprecated = deprecated\n\
cms-status-opt-superseded = superseded\n\
cms-status-opt-rejected = rejected\n\
cms-on-this-page = On this page\n\
cms-tooling-catalog-title = Tooling Catalog & Release Scanner\n\
cms-tooling-catalog-sub = Deterministic crates.io version monitoring linked to architectural decision records.\n\
cms-run-scan = Run crates.io Scan\n\
cms-th-tool = Tool\n\
cms-th-installed = Installed\n\
cms-th-latest = Latest\n\
cms-th-purpose = Purpose\n\
cms-add-tool-heading = Track Another Underlying Crate / Tool\n\
cms-add-tool-key-ph = Key (e.g. reqwest)\n\
cms-add-tool-name-ph = Display Name\n\
cms-add-tool-pkg-ph = crates.io package\n\
cms-add-tool-ver-ph = Installed version\n\
cms-add-tool-purpose-ph = Why ExoNovel depends on it\n\
cms-add-tool-btn = Add Tool\n\
cms-ai-providers-title = AI Inference Providers & Active Models\n\
cms-ai-providers-sub = Configured local CLI runtime and verified active provider models available in this environment.\n\
cms-refresh-models = Refresh Live Models\n\
cms-ai-empty = No active inference providers configured in this environment.\n\
cms-model-deprecated = Deprecated\n\
cms-model-cooldown = Cooldown\n\
cms-model-active = Active\n\
cms-maturity-proposals-title = Maturity Proposals\n\
cms-maturity-proposals-sub = Generate upgrade recommendations for tracked dependencies and accept or dismiss proposals.\n\
cms-generate-proposal = Generate Proposal Note\n\
cms-proposals-empty = No proposal notes in this filter yet. Select a tool above and click Generate Proposal Note.\n\
cms-proposal-filter-all = All\n\
cms-proposal-filter-open = Open\n\
cms-proposal-filter-accepted = Accepted\n\
cms-proposal-filter-dismissed = Dismissed\n\
cms-proposal-status-prefix = Status:\n\
cms-proposal-accept = Accept Proposal\n\
cms-proposal-dismiss = Dismiss\n\
cms-proposal-reopen = Reopen\n\
cms-proposal-rationale = Diagnostics / Rationale:\n\
cms-owner-tasks-title = External Owner & Ops Checklist\n\
cms-owner-tasks-sub = Tasks requiring external consoles or production server configuration. Check a box when done to persist completion state in the database.\n\
cms-task-done = Done\n\
cms-task-pending = Pending\n\
cms-msg-redirecting-google = Redirecting to Google consent screen...\n\
cms-msg-saving-gdoc = Saving active ADR to Google Docs...\n\
cms-msg-saving-md = Backing up active ADR as .md to Google Drive...\n\
cms-msg-save-failed = Save failed.\n\
cms-toast-saved-drive = Saved to Google Docs / Drive\n\
cms-msg-backing-up-archive = Backing up full ExoNovel Docs & ADR archive to Google Drive (this may take a moment)...\n\
cms-msg-archive-failed = Archive backup failed.\n\
cms-toast-archive-backed-up = Archive backed up to Google Drive\n\
cms-toast-task-done = Task marked complete\n\
cms-toast-task-reopened = Task reopened\n\
cms-toast-task-failed = Failed to update task\n\
cms-msg-saving-adr = Saving MADR 4.0.0 record...\n\
cms-msg-missing-token = Missing session token.\n\
cms-toast-adr-saved = ADR saved to CMS\n\
cms-toast-dep-linked = Tooling dependency linked to ADR\n\
cms-msg-scanning-crates = Running deterministic crates.io release scan...\n\
cms-toast-scan-done = crates.io release catalog updated\n\
cms-msg-scan-failed = Scan failed.\n\
cms-msg-refreshing-models = Refreshing live /v1/models across configured inference runtimes...\n\
cms-toast-models-refreshed = Live provider models refreshed\n\
cms-msg-generating-proposal = Running active inference proposal analysis...\n\
cms-toast-proposal-generated = Maturity proposal note generated\n\
cms-toast-proposal-updated = Proposal status updated\n\
cms-toast-tool-added = Tool added to Maturity Catalog\n\
cms-toast-copied = Copied text to clipboard\n\
nav-group-account = Account\n\
nav-group-workspace = Workspace & Delivery\n\
nav-group-admin = Administration\n\
nav-group-writing = Writing & Collaboration\n\
nav-group-commerce = Billing & Reader Access\n\
nav-group-personalization = Personalization\n\
split-resize-aria = Resize navigation sidebar\n\
groups-context-collab = Collaboration context\n\
groups-context-readers = Readership context\n\
groups-context-custom = Custom group\n\
groups-builtin-badge = Built-in\n\
groups-auto-readers-hint = Inviting to Collaborate automatically adds membership to Readers.\n\
groups-also-include-label = Also include in this invitation:\n\
groups-invite-readers-btn = Invite to Readers\n\
notif-accept-btn = Accept\n\
notif-accepted-badge = Accepted\n\
scratchpad-title-ph = Working title or prompt...\n\
scratchpad-body-ph = Write freely here — your edits sync live via Loro...\n\
scratchpad-collab-chip = Members\n\
scratchpad-invite-note-ph = Add a short note for this invite...\n\
scratchpad-send-invite-btn = Invite\n\
scratchpad-invite-btn = Invite\n\
scratchpad-invite-sent-toast = Scratchpad invitation sent\n\
scratchpad-readers-chk = Readers\n\
scratchpad-collab-chk = Collaborators\n\
scratchpad-collabs-toggle-aria = Toggle members panel\n\
scratchpad-owner-title = Owner / Manager\n\
scratchpad-invited-title = Invited\n\
scratchpad-sync-active-aria = Syncing live edits\n\
scratchpad-sync-idle-aria = Loro synced\n\
notif-invite-email-pref-title = Collaborator & Reader Invites\n\
notif-invite-email-pref-desc = Send notifications and transactional emails when inviting participants.\n\
scratchpad-cancel-btn = Cancel\n\
scratchpad-no-candidates = No other writers available to invite yet.\n\
scratchpad-status-invited = invited\n\
scratchpad-status-active = active\n\
scratchpad-status-owner = owner\n\
scratchpad-in-collabs-badge = In Collaborators\n\
scratchpad-create-work-btn = Create Work\n\
scratchpad-work-created-badge = Work\n\
scratchpad-synced-label = Loro synced\n\
scratchpad-syncing-label = Syncing Loro...\n\
scratchpad-editing-suffix = is editing\n\
scratchpad-switcher-label = Active scratchpad\n\
works-shared-empty = No collaborative works created yet.\n\
works-collab-count-suffix = collaborators\n\
guides-header-sub = Step-by-step guides for High School and University writers exploring collaborative storytelling on ExoNovel.\n\
guides-group-start = Getting Started\n\
guides-group-chapters = Chapters\n\
nav-collapse-sidebar = Collapse navigation sidebar\n\
nav-expand-sidebar = Show navigation sidebar\n\
status-away = Away\n\
status-working = Working\n\
status-writing = Writing\n\
status-offline = Offline\n\
presence-section-title = Presence Statuses\n\
presence-show-profile = Show my status on my Profile\n\
presence-current-label = Current Status\n\
presence-manage-label = Custom Status List\n\
presence-add-ph = Add status (e.g. Brainstorming)...\n\
presence-add-btn = Add Status\n\
presence-toast-saved = Status updated\n\
profile-email-label = Account Email\n\
profile-email-edit = Edit Email\n\
profile-email-save = Save Email\n\
profile-email-ph = you@example.com\n\
profile-email-toast-saved = Email updated\n\
profile-email-unset = No email set\n\
profile-referred-as = as\n\
profile-copy-did-aria = Copy did:peer\n\
device-acct-switch-title = Switch Account on This Device\n\
device-acct-active = Signed in\n\
device-acct-forget = Remove remembered account from this device\n\
device-acct-switched = Switched account\n\
device-acct-forgotten = Removed remembered account\n\
device-acct-pending-did = Pending key\n\
scratchpad-create-btn = Create\n\
scratchpad-members-chip = Members\n\
scratchpad-in-members-badge = In Members\n\
persona-current-badge = Current\n\
profile-email-save-failed = Failed to update email.\n\
scratchpad-invite-trigger = Invite...\n\
scratchpad-readers-label = Readers\n\
device-acct-add = Add Account\n\
device-acct-switch-failed = Could not switch account\n\
scratchpad-create-menu-aria = Choose work format to create\n\
persona-menu-aria = Active writing persona\n\
persona-active-label = Active Persona\n\
persona-manage-btn = Manage Personas...\n\
profile-email-sso-locked = Managed by sign-in provider\n\
live-disconnected-aria = Real-time stream disconnected — reconnecting\n\
live-idle-aria = Connected to real-time stream (idle)\n\
live-arriving-aria = Live community updates arriving\n\
scratchpad-occupancy-aria = Active collaborators in this document\n\
scratchpad-editing-title = editing title\n\
scratchpad-editing-body = editing body\n\
scratchpad-joined-notice = joined the scratchpad\n\
scratchpad-left-notice = left the scratchpad\n\
scratchpad-tenant-conflict = Account changed while syncing; reload or switch back to retry.\n\
scratchpad-joined-toast = Joined collaborative document\n\
scratchpad-invite-unavailable = Could not open document invitation.\n\
profile-overview-invites-banner = Pending collaborator and reader alerts awaiting your response\n\
profile-overview-invites-btn = Review in Groups & Invites\n\
profile-incoming-title = Incoming Collaborator & Reader Alerts\n\
profile-incoming-sub = Accept alerts to collaborate on a live document or follow as a Reader.\n\
profile-incoming-empty = No pending collaborator or reader alerts right now.\n\
profile-incoming-accept-btn = Accept & Open\n\
profile-incoming-role-collaborator = Collaborator\n\
profile-incoming-role-reader = Reader\n\
scratchpad-reading-prefix = Reading\n\
scratchpad-writing-with-prefix = Writing w/\n\
scratchpad-readonly-badge = Read-only\n",
    }
}

pub fn render_ftl_pack(code: &str) -> Option<String> {
    let clean = code.strip_suffix(".ftl").unwrap_or(code).trim();
    let seed = LOCALES.iter().find(|l| l.code == clean)?;
    let extra = extended_ui_block(seed.code);
    Some(format!(
        "# ExoNovel Fluent Locale Pack ({code})\n\
         # Direction: {dir} | Willow Read-Only Blob: /public/i18n/{code}.ftl\n\n\
         nav-desk = {nav_desk}\n\
         nav-dear-world = {nav_dear_world}\n\
         nav-docs = {nav_docs}\n\
         nav-profile = {nav_profile}\n\
         nav-preferences = {nav_preferences}\n\
         nav-sign-out = {nav_sign_out}\n\
         ui-lang-label = {ui_lang_label}\n\
         input-lang-label = {input_lang_label}\n\
         live-sync-label = {live_sync_label}\n\
         profile-title = {profile_title}\n\
         preferences-title = {preferences_title}\n\
         notifications-title = {notifications_title}\n\
         save-label = {save_label}\n\
         back-to-desk = ← {nav_desk}\n\
         {extra}",
        code = seed.code,
        dir = seed.dir,
        nav_desk = seed.nav_desk,
        nav_dear_world = seed.nav_dear_world,
        nav_docs = seed.nav_docs,
        nav_profile = seed.nav_profile,
        nav_preferences = seed.nav_preferences,
        nav_sign_out = seed.nav_sign_out,
        ui_lang_label = seed.ui_lang_label,
        input_lang_label = seed.input_lang_label,
        live_sync_label = seed.live_sync_label,
        profile_title = seed.profile_title,
        preferences_title = seed.preferences_title,
        notifications_title = seed.notifications_title,
        save_label = seed.save_label,
        extra = extra,
    ))
}


pub async fn api_i18n_catalog() -> impl IntoResponse {
    Json(serde_json::json!({
        "count": LOCALES.len(),
        "publicWillowNamespace": "exonovel-public-assets",
        "locales": catalog_list(),
    }))
}

pub async fn api_i18n_pack(Path(locale): Path<String>) -> impl IntoResponse {
    let Some(ftl) = render_ftl_pack(&locale) else {
        return (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Locale pack not found." })),
        )
            .into_response();
    };
    let mut headers = axum::http::HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/plain; charset=utf-8"),
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("public, max-age=3600"),
    );
    (StatusCode::OK, headers, ftl).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn extract_ftl_keys(pack: &str) -> BTreeSet<String> {
        pack.lines()
            .filter_map(|line| {
                let trimmed = line.trim();
                if trimmed.is_empty() || trimmed.starts_with('#') {
                    return None;
                }
                trimmed.split_once('=').map(|(k, _)| k.trim().to_string())
            })
            .collect()
    }

    #[test]
    fn exposes_30_locales_with_rtl_arabic_hebrew_and_persian() {
        let list = catalog_list();
        assert_eq!(list.len(), 30);
        assert_eq!(direction_for_locale("ar"), "rtl");
        assert_eq!(direction_for_locale("he"), "rtl");
        assert_eq!(direction_for_locale("fa"), "rtl");
        assert_eq!(direction_for_locale("uk"), "ltr");
        assert!(render_ftl_pack("fa.ftl").is_some());
        assert!(render_ftl_pack("zu.ftl").is_some());
    }

    #[test]
    fn ui_packs_have_identical_keys_across_full_locales() {
        let en_keys = extract_ftl_keys(&render_ftl_pack("en").expect("en pack"));
        for code in ["de", "pl", "ru", "uk", "fa"] {
            let keys = extract_ftl_keys(&render_ftl_pack(code).expect(code));
            assert_eq!(en_keys, keys, "{code} FTL keys diverge from en");
        }
    }
}
