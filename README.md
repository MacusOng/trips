# Trips — Mako's travel companion

A phone-first Python Shiny app that runs entirely in the browser (Shinylive) and is served free by GitHub Pages.

- **Today** — the day's plan, map, due-soon tasks, next bookings and daily habits
- **Days** — any day's plan with a numbered route map
- **Book** — every confirmation with its reference and a Maps link
- **To-do** — colour-coded checklist you can tick
- **Spend** — quick expense log with totals against the daily target, CSV export

## Privacy
Trip data in `app/trips/*.enc.json` is encrypted (AES-256-GCM, PBKDF2-SHA256 600k). It is only decrypted
on your phone after you enter the passphrase. The plain-text source never enters this repo.
PINs and card numbers are not stored at all. Ticks and expenses stay in your phone's browser storage.

## Updating
Changes are made by Claude: edit the private trip file, re-encrypt, push. GitHub Actions rebuilds the site.
