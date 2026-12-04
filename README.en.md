# Gallery Memo · 看展备忘录

[简体中文](README.md) · [Product tour and interactive demo](https://gallery-memo-landing.vercel.app/) · [Apache 2.0](LICENSE)

**Turn the photos from a gallery visit into your own private art catalogue.**

You come home from an exhibition with hundreds of photos. The painting is tilted, the label is blurry, and a few shots of the room separate the two. Gallery Memo brings the artwork, its label, and photos from the visit together in one record. You can enjoy the corrected image on its own and return to the original photos whenever you like.

![Gallery Memo's English collection showing demo artworks by Van Gogh and Monet](docs/screenshots/collection-en.webp)

> These are screenshots of the app. The collection uses public-domain artworks. The organizer and darkroom show sample scenes generated from those artworks.

## From camera roll to collection

1. **Import the originals.** Select photos in batches. Gallery Memo reads the capture times from EXIF and creates local previews for iPhone HEIC photos while keeping the original files.
2. **Review the groups.** Start with groups based on capture time, then review local visual suggestions. Merge or split groups, assign artwork, label, and gallery photos, or link a single label to several works.
3. **Straighten the artwork and read the label.** Move four corners in the darkroom, choose whether to keep the frame, and adjust brightness, exposure, and contrast. Select the label area to read it with local OCR, then review the suggested title, artist, date, and medium. Recognition supports Simplified Chinese, English, Russian, and Armenian.
4. **Save and revisit.** Search by artwork or artist, view the original photos and edit history, or open the artwork in full screen. Switch between Chinese and English at any time. The original label text stays in its own language.

![The organizer groups artwork, gallery, and label photos by work](docs/screenshots/organizer-en.webp)

![The darkroom shows four corner handles and frame controls on a demo photo of Monet's Water Lilies](docs/screenshots/darkroom-en.webp)

## Try it and install it

The [product tour](https://gallery-memo-landing.vercel.app/) offers sample artwork search, filters, and a before-and-after comparison. Run the app locally for photo import, the darkroom, and your own collection.

You need Node.js and npm. These steps were verified with Node.js 24.

```bash
git clone https://github.com/isalicema/gallery-memo.git
cd gallery-memo
npm ci
npm run build
npm run preview
```

Open [http://127.0.0.1:4175](http://127.0.0.1:4175/) in desktop Chrome and install Gallery Memo from the address bar or browser menu. Once the app has cached its files, it can open in its own window, import photos, and read labels offline.

For development, run `npm run dev` and open [http://127.0.0.1:4174](http://127.0.0.1:4174/). Run `npm run probe` for the Chrome regression suite. With both development and build previews running, use `npm run probe:desktop` to check installation and offline behavior.

## Your photos and collection stay local

Photo decoding, visual matching, perspective correction, and OCR run in your browser. Artwork records use IndexedDB. Photos use the Origin Private File System (OPFS), with IndexedDB as a fallback. Group suggestions combine capture times, OpenCV.js ORB feature matching, and visual cues for you to review. Label recognition uses Tesseract.js and local language data.

Each browser profile and app address has its own collection. Clearing site data may remove it. Export a full ZIP before switching devices, browsers, or addresses to take your artworks, groups, originals, edited images, and adjustment history with you. Restore checks the format and image SHA-256 hashes before asking you to replace the current collection.

## License and credits

The original project code and documentation are licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for the sources and terms of the demo artworks, fonts, OCR language data, and runtime dependencies.

**Made with Kimi K3.1 Pro, Gemini 4 Neon, GPT 6.2 Sol by Machiwhale Studio**

[Studio](https://www.machiwhale.com/) · [Sister project: My Museum](https://museum.machiwhale.com/)
