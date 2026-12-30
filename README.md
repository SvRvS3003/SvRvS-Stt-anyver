# SvRvS Stt anyver

Telegram'ning ochiq manbali **TinyASR** dvigateliga asoslangan mustaqil ovozli diktant paneli (Windows).
`Alt+Q` bosilganda ixcham Telegram uslubidagi panel chiqadi, gapirganda matn **real vaqtda** yoziladi,
tahrirlanadi va `Send` bilan avval fokusda bo'lgan ilovaning o'sha kursor joyiga kiritiladi.

## Imkoniyatlar

- Real-time streaming (TinyASR `Session`: har 320 ms da `partial`, pauzada `commit`)
- Telegram'ning haqiqiy Lottie animatsiyalari (Android + Desktop `.json`/`.tgs` fayllari)
- 6 til: O'zbek (Lotin/Kirill/aralash), English, Русский, Українська
- 100% lokal ishlaydi, internet talab qilmaydi (model yuklangandan keyin)
- Kursor joyini eslab qoladi: `Alt+Q` paytida qaysi maydonda turgan bo'lsa, `Send` o'sha yerga yozadi
- Matn o'sganda panel avtomatik kattalashadi (118–300 px), scroll ko'rinmaydi
- Mikrofon tanlash, tahrirlash, nusxalash, tozalash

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
Yoki muallifning tayyor binarlaridan foydalaning.

## Ishga tushirish

```bat
start.bat
```

Dastur fon rejimida ishlaydi; `Alt+Q` — panelni ochish/yopish.

### Kompyuter yonganda avtostart

`TelegramSTT.vbs` ni nusxalab qo'ying:

```
%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\TelegramSTT.vbs
```

Fayl ichidagi yo'lni o'z papkangizga moslang. Dastur ko'rinmas holda ishga tushadi va `Alt+Q` ni kutadi.

## Boshqaruv

- `Alt+Q` — panelni ko'rsatish / yashirish
- Mikrofon tugmasi — diktantni boshlash; qizil kvadrat — to'xtatish
- `🌐 O'zbek ^` — tilni tanlash
- `Send` — saqlangan oynaning kursor joyiga yuborish (Ctrl+V)
- `⚙` — mikrofon tanlash, nusxalash, tozalash, yopish
- `Esc` — yopish; `Ctrl+Enter` — yuborish
- Matn maydonida bevosita tahrirlash mumkin

## Tuzilishi

```
main.js            Electron main: Alt+Q, single-instance, TinyASR jarayoni, fokus/kursor
renderer.js        Lottie animatsiyalar, mikrofon oqimi, real-time matn, auto-size
index.html         Panel tuzilishi
style.css          Telegram uslubidagi ko'rinish va animatsiyalar
animations/        Telegram'ning haqiqiy Lottie fayllari
core/              C++ manba (stt_stream.cpp, win_target.cpp) + binarlar
models/            uz.tzf, en-ru-uk.tzf, silero_vad.onnx, tinypar.tpar, tinylid.bin
scripts/           fetch_models.py, build_core.bat
```

## Til qo'shish

Yangi `.tzf` modelini `models/` ga tashlang, `main.js` dagi `LANG_MODELS` va `index.html` dagi
`#langSelect` ro'yxatiga qo'shing. Modellar: https://huggingface.co/TelegramMessenger/TinyASR (Apache-2.0).

## Litsenziya

MIT. TinyASR dvigateli va modellari — Apache-2.0 (dkaraush/tinyasr, TelegramMessenger/TinyASR).
Telegram Lottie animatsiyalari Telegram'ga tegishli (o'quv/ichki foydalanish uchun).
