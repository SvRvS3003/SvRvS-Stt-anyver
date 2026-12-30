# SvRvS Stt anyver

![SvRvS Stt anyver panel](screenshots/panel.png)

Telegram'ning ochiq manbali **TinyASR** dvigateliga asoslangan mustaqil ovozli diktant paneli (Windows).
`Alt+Q` bosilganda ekranda ixcham suv sariq-yashil panel chiqadi, gapirganda matn **real vaqtda**
yoziladi, tahrirlanadi va `Send` bilan avval fokusda bo'lgan ilovaning o'sha kursor joyiga kiritiladi.

Muallif: **SvRvS** — https://github.com/SvRvS3003

## Imkoniyatlar

- Real-time streaming (TinyASR `Session`: har 320 ms da `partial`, pauzada `commit`)
- Ochilish/yopilish: panelning haqiqiy piksellaridan (har piksel bitta zarracha) prujina fizikasi bilan
  diffuziya — nuqtalar bir marta yig'ilib panelni yasaydi, yopilishda xuddi shu joydan sochilib ketadi
- Panel foni — oqib turadigan suv sariq-yashil gradient; o'z nuri bilan nafas oladi va gapirganda
  ovoz ritmiga qarab tezlashadi/sekinlashadi, jimlikda default ritmda qoladi
- Telegram'ning haqiqiy Lottie animatsiyalari (Android + Desktop `.json`/`.tgs` fayllari)
- 6 ta til tanlovi, 2 model (`uz.tzf`, `en-ru-uk.tzf`): O'zbek (Lotin/Kirill/aralash), English, Русский, Українська
- 100% lokal ishlaydi, internet talab qilmaydi (model yuklangandan keyin)
- Kursor joyini eslab qoladi: `Alt+Q` paytida qaysi maydonda turgan bo'lsa, `Send` o'sha yerga yozadi
- Panel kursor tepasida 1 sm (joy bo'lmasa pastda), ekran chetlaridan chiqmaydi
- Matn o'sganda panel avtomatik kattalashadi (118–300 px), scroll ko'rinmaydi
- Sozlamalar: mikrofon tanlash, `Chaqirilganda mikrofon yoniq` toggle, nusxalash, tozalash, yopish
- Matn maydonida diktant davomida ham tahrirlash mumkin — keyingi so'zlar tahrirdan keyin qo'shiladi

## Ko'rinish

![Sozlamalar menyusi](screenshots/menu.png)

Ochilishda panel piksellaridan nuqtalar prujina bilan yig'iladi, yopilishda xuddi shu joydan sochilib ketadi:

![Ochilish diffuziyasi](screenshots/fx.png)

## Talablar

- Windows 10/11 x64
- Node.js 20+
- Python 3.10+ (faqat modellarni yuklash uchun)
- MSVC Build Tools (faqat `core` exe'larini yig'ish uchun)

## O'rnatish

```bat
npm install
python scripts\fetch_models.py
```

`core\stt_stream.exe`, `core\win_target.exe` va `core\tinyasr.lib` repo'ga qo'shilmagan.
`tinyasr.lib` ni rasmiy manbadan yig'ing:

```bat
git clone --depth 1 --filter=blob:none --sparse https://github.com/dkaraush/tinyasr.git
cd tinyasr
git sparse-checkout set src include
cargo build --release --features c-api
copy target\release\tinyasr.lib ..\TelegramSTT\core\
```

So'ng `scripts\build_core.bat` ni "x64 Native Tools Command Prompt" ichida ishga tushiring.

## Ishga tushirish

```bat
start.bat
```

Dastur fon rejimida ishlaydi; `Alt+Q` — panelni ochish/yopish.

### Kompyuter yonganda avtostart

`TelegramSTT.vbs` ni Startup papkasiga nusxalab qo'ying:

```
%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\TelegramSTT.vbs
```

U papkadagi ishchi skriptni chaqiradi (yo'lni o'z papkangizga moslang):

```vbs
Set sh = CreateObject("WScript.Shell")
sh.Run "wscript.exe ""C:\Users\SvRvS\TelegramSTT\TelegramSTT.vbs""", 0, False
```

`TelegramSTT.vbs` o'zi joylashgan papkani topib, Electron'ni ko'rinmas holda ishga tushiradi va `Alt+Q` ni kutadi.
Ishga tushgan har bir seans `app.log` fayliga yoziladi (boot, `Alt+Q`, xatolar).

## Boshqaruv

- `Alt+Q` — panelni ko'rsatish / yashirish
- Mikrofon tugmasi — diktantni boshlash; qizil kvadrat — to'xtatish
- `O'zbek ^` — tilni tanlash
- `Send` — saqlangan oynaning kursor joyiga yuborish (Ctrl+V)
- `⚙` — sozlamalar: mikrofon, avto-mikrofon, nusxalash, tozalash, yopish
- `Esc` — yopish; `Ctrl+Enter` — yuborish
- Panelning bo'sh joyidan ushlab sudrash mumkin — keyingi ochilishlar shu joyda bo'ladi
- Matn maydonida bevosita tahrirlash mumkin

## Tuzilishi

```
main.js            Electron main: Alt+Q, single-instance, TinyASR jarayoni, fokus/kursor, FX holati
renderer.js        Lottie animatsiyalar, mikrofon oqimi, real-time matn, diffuziya, suv gradient
index.html         Panel tuzilishi
style.css          Suv gradient, glow, menyu va animatsiyalar
animations/        Telegram'ning haqiqiy Lottie fayllari
core/              C++ manba (stt_stream.cpp, win_target.cpp, tinyasr.h) + binar
models/            uz.tzf, en-ru-uk.tzf, silero_vad.onnx, tinypar.tpar, tinylid.bin
scripts/           fetch_models.py, build_core.bat
```

## Til qo'shish

Yangi `.tzf` modelini `models/` ga tashlang, `main.js` dagi `LANG_MODELS` va `index.html` dagi
`#langSelect` ro'yxatiga qo'shing. Modellar: https://huggingface.co/TelegramMessenger/TinyASR (Apache-2.0).

## Litsenziya

MIT. TinyASR dvigateli va modellari — Apache-2.0 (dkaraush/tinyasr, TelegramMessenger/TinyASR).
Telegram Lottie animatsiyalari Telegram'ga tegishli.
