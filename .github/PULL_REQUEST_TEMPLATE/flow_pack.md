## Flow Pack Submission / 工作流广场投稿 PR

- **Pack ID (`slug`)**:
- **Display Name (EN / 中文)**:
- **Author & HTTPS Profile URL (GitHub / X)**:
- **Zero-API-Key (`noApiKey: true`)?**: Yes / No
- **Demo Screenshot / Sample Output**: (attach image or short clip below)

### Verification Checklist

- [ ] Pack folder lives in `src/plaza/packs/<id>/` (or `src/workflows/<id>/` if official) and is registered in `src/plaza/registry.json`
- [ ] `npm run validate:packs` (`node scripts/validate-flow-pack.mjs --all`) passes with 0 errors
- [ ] `npm run build && npm test` passes locally
- [ ] Pure UTF-8 text files only (no binaries, no `__pycache__`, no symlinks, no hardcoded `/Users/...` or API keys)
- [ ] If `noApiKey: true`, executes 100% locally using Python/Pillow/FFmpeg/Node with zero paid API calls
- [ ] Tested end-to-end on real input media and visually verified outputs
