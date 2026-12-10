# Roshan Giri — Portfolio

Personal portfolio: aerospace engineering and visual design. Plain HTML, CSS and JavaScript —
no framework, no build step.

## Run locally

```sh
npm start            # serves the folder (npx serve)
# or
python3 -m http.server 8000
```

Open the printed address. Opening `index.html` directly also works, but use a server to test the
CV viewer.

## Project structure

```
index.html            the single page
learn-aircraft-simulator.html  standalone 3D flight simulator, launched from the cloud icon
404.html              not-found page
css/style.css         all styles (tokens in :root at the top)
css/sticker-peel.css  styles for the interactive hero sticker
js/main.js            loader, stacked scroll, projects rail, simulator dialog, contact form, CV dialog
js/sticker-peel.js    the peelable die-cut sticker (vanilla JS, no dependencies, reusable)
tools/make-sticker.py cuts a new sticker out of an illustration (see "Hero sticker")
assets/
  images/             optimised WebP artwork
  icons/              favicon.svg, PWA + Apple touch icons
  social/             og-image.png (1200×630 share card)
  cv/                 put RoshanGiri_CV.pdf here
favicon.ico           legacy favicon
site.webmanifest      app metadata and icons
robots.txt            crawler rules (points at the sitemap)
sitemap.xml           single-page sitemap
```

## Hero sticker

The hero portrait is an interactive die-cut vinyl sticker (`js/sticker-peel.js`).

- **Mouse:** hover lifts the nearest corner · press = deeper peel · drag to move it (it glides back) · click to peel it off; it pastes itself back.
- **Touch:** tap to peel, tap again to peel off, tap elsewhere to stick it down. Page scrolling is never blocked.
- **Keyboard:** focus it, then Enter / Space.
- **Reduced motion:** no intro, swing or inertia.
- Hover only reacts over the actual die-cut shape (a small bit-grid in `data-shape`), not the transparent corners.
- The animation loop sleeps when nothing is moving.

Options go in `data-options='{"finish":"holographic","backColor":"#cfe0ff"}'` on the `.sticker-stage` element
(`finish`, `peelBackHoverPct`, `peelBackActivePct`, `curlRadius`, `backColor`, `lightingIntensity`,
`shadowIntensity`, `swing`, `friction`, `bounce`, `draggable`, `returnHome`, `intro`, `hint`).

**Swap the picture:** put a flat illustration with a white outline in a folder and run

```
python3 tools/make-sticker.py my-illustration.jpg out/
```

Copy `out/hero-sticker.webp` to `assets/images/`, paste `out/shape.txt` into the `data-shape` attribute in
`index.html`, and update the `width`/`height` on the `<img>` if the aspect ratio changed.

## Things to update

| What                                                                                    | Where                                                                                                      |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| **CV** — add your PDF as `assets/cv/RoshanGiri_CV.pdf`                                  | `assets/cv/` (viewer shows a friendly message until it exists)                                             |
| **Domain** — currently `https://roshangiri.com/`                                        | `<link rel="canonical">`, Open Graph tags and JSON-LD in `index.html`, plus `robots.txt` and `sitemap.xml` |
| **Email** — `hello@roshangiri.com`                                                      | footer link and CV fallback in `index.html` (the contact form reads the footer link)                       |
| **Projects** — seven cards, five still use stock Unsplash photos and none link anywhere | "Projects worth bragging about" section in `index.html`                                                    |
| **Colours**                                                                             | CSS variables at the top of `css/style.css`                                                                |

## Deploy (GitHub Pages)

1. Repo → Settings → Pages → deploy from the `main` branch, root folder.
2. Keep `.nojekyll` so folders are served as-is.
3. For a custom domain add a `CNAME` file containing the domain.

`404.html` uses root-relative links (`/`), which assumes the site is served from the domain root
(a custom domain or a `username.github.io` repo).

## Code style

Prettier is configured (`npm run format`, `npm run format:check`). Files use 2-space indentation,
LF line endings and a final newline (`.editorconfig`).

## Notes

- Fonts load from Google Fonts: Montserrat, Unbounded, Outfit and Kaushan Script.
- The page respects `prefers-reduced-motion`; flip cards then switch without animating.
- Keep images and the CV as normal Git files. GitHub Pages does not serve Git LFS files.
