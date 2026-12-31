# Samarth Pai — Anime Wrap (2026 & 2025)

A minimal, print-inspired **Anime Yearbook** for GitHub Pages showcasing your **2026 Anime Wrap** and **2025 Archive**.

## Highlights
- **Only Your Categories:** Strictly features the categories from your list (Best Anime Series, Longest Animes, Best Openings & Endings, Movies, School, Romance, Mystery, Most Unique, Finale, Animation, Best Studios, and all 6 Character Awards) plus your title count — no watch-time stats, no monthly charts, and no comparison view.
- **Fast, Reliable Posters & Character Portraits:** Fetches all anime posters in one batched **AniList GraphQL** request and all character portraits in two batched requests, with automatic **Jikan API v4** fallback for brand-new entries, exact MAL character redirects, and studio logos. Cached in `localStorage`.
- **Direct Redirects:** Every anime poster opens its MyAnimeList page, every character portrait opens its MyAnimeList character page, every studio links to its MAL producer page, and every opening/ending opens the verified TV-size YouTube video.
- **Print-Zine Aesthetic:** Warm washi-paper editorial theme by default, with a one-click **Sumi** charcoal dark toggle in the header.

## Deploy to GitHub Pages
1. Extract `anime-wrap-2026.zip` (or upload `index.html`, `styles.css`, `data.js`, `app.js`, and `.nojekyll`) into the root of your GitHub repository (`main` branch).
2. Open **Settings -> Pages**, choose **Deploy from a branch**, select `main` and `/ (root)`, and click **Save**.
