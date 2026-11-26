# Chrome Web Store Listing — Safe Unfollow for X

> Last Updated: 2026-11-26

## Store Listing

**Extension Name** [REQUIRED]
Safe Unfollow for X

*(zh_CN localized name: 安全取关助手 for X)*

**Short Description** [REQUIRED]
Audit your X Following list, protect verified or whitelisted accounts, and unfollow selected accounts at safe human-paced intervals.

*(zh_CN: 在 X Following 列表全量扫描未回关或非蓝V账号，支持白名单与认证保护、拟人随机间隔、分/时/日防风控限速与定时清理。)*

**Detailed Description** [REQUIRED]
Keep your X Following list clean without risking aggressive rate limits — review who follows you back, protect verified or whitelisted accounts, and clean up at calm, human-paced intervals.

FEATURES
• Full Following Audit — Scan your entire Following list to see total accounts, verified accounts protected, and matched accounts, with one-click handle export.
• Flexible Filter Rules — Choose between non-verified accounts, non-verified non-mutual accounts, or all accounts not following you back.
• Whitelist & Verified Protection — Click "Keep" on any account card or paste handles into the whitelist to permanently protect accounts from being unfollowed.
• Human-Paced Safety Controls — Enforces a strict 2-per-minute ceiling, customizable hourly and 24-hour quotas, randomized 30s+ delays, and automatic periodic pauses.
• Scheduled & Resumable Cleanup — Start immediately or schedule a future run with live ETA estimation; pauses automatically if you leave your Following page and resumes when you return.
• Clean & Unobtrusive — The floating panel only appears on your own Following page and stays hidden everywhere else on X.
• Bilingual Interface — Automatically switches between English and Simplified Chinese based on your browser language.

HOW TO USE
1. Click the Safe Unfollow for X toolbar icon and click "Open Following Page" (or visit x.com/<your-handle>/following).
2. Choose your target filter and protect any accounts you want to keep by clicking "Keep" or adding them to your whitelist.
3. Click "Full Audit" or "This Screen" to preview matched accounts highlighted in red.
4. Set your cleanup count and click "Start" (or schedule a time) — you can pause or stop anytime with one click.

PRIVACY
Safe Unfollow for X runs 100% locally in your browser. It does not collect, track, or send your account details, Following list, or whitelist to any external server. All settings and local quota counters stay strictly on your device.

PERMISSIONS
• Storage — Saves your pacing limits, target filter, whitelist, local 24-hour quota counters, and active cleanup progress on your device.
• Alarms — Triggers a cleanup job at the future date and time you explicitly schedule.
• Tabs — Opens or focuses your X Following page when you click "Open Following Page" or when a scheduled cleanup starts, and pauses cleanup if you navigate away.
• Access to x.com and twitter.com — Required to inspect your Following list, highlight matched accounts, and click native Unfollow controls at your chosen pace.

SUPPORT
Questions or bug reports? Contact chenguodong@gmail.com or open an issue at https://github.com/oakvillechen/safe-unfollow-for-x.

Version 1.0.0 — Initial public release.

**Category** [REQUIRED]
Social & Communication

**Single Purpose** [REQUIRED]
Helps X users audit their Following list, protect whitelisted or verified accounts, and unfollow matched accounts at configurable human-paced intervals.

**Primary Language** [REQUIRED]
English (with Simplified Chinese `zh_CN` localization)

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `icons/icon128.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 PNG | ✅ Ready | `store-assets/promo-small-440x280.png` |
| Screenshot 1 [REQUIRED] | 1280×800 PNG | ⬜ Capture on x.com | `store-assets/screenshot-1-panel.png` |
| Screenshot 2 [RECOMMENDED] | 1280×800 PNG | ⬜ Capture on x.com | `store-assets/screenshot-2-audit.png` |
| Screenshot 3 [RECOMMENDED] | 1280×800 PNG | ⬜ Capture on x.com | `store-assets/screenshot-3-popup.png` |

### Screenshot Notes
1. **Screenshot 1 (1280×800)**: X Following page showing highlighted matched accounts, inline `🛡️ Keep` buttons, and the Safe Unfollow floating control panel.
2. **Screenshot 2 (1280×800)**: Full audit results list inside the floating panel with Verified protection count, Copy button, and ETA preview.
3. **Screenshot 3 (1280×800)**: Extension toolbar popup showing 1m/1h/24h quota pills, whitelist box, and "Open Following Page" button.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `storage` | permissions | Stores user-configured rate limits, target filter strategy, whitelist handles, local 24-hour unfollow timestamps (for quota enforcement), and scheduled job status strictly on the user's device. |
| `alarms` | permissions | Fires a one-shot alarm at the future date/time the user schedules for a Following-list cleanup job. |
| `tabs` | permissions | Finds or opens the user's `x.com/<handle>/following` tab when clicking "Open Following Page" or when a user-scheduled cleanup starts, and detects SPA navigation away from the Following page so cleanup pauses safely. |
| `https://x.com/*`, `https://twitter.com/*` | host_permissions | Needed exclusively on the user's own Following page to identify verified/mutual badges, inject inline whitelist Keep buttons, and perform user-initiated unfollow actions. Never accesses any other websites. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | — | No |
| Health info | No | No | — | No |
| Financial info | No | No | — | No |
| Authentication info | No | No | — | No |
| Personal communications | No | No | — | No |
| Location | No | No | — | No |
| Web history | No | No | — | No |
| User activity | No | No | — | No |
| Website content | No (processed locally on x.com only, never transmitted) | No | — | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
`https://oakvillechen.github.io/safe-unfollow-for-x/privacy-policy.html`
*(Ready-to-host file created at `docs/privacy-policy.html` — enable GitHub Pages on `docs/` in a public repo before submitting.)*

## Distribution

**Visibility**: Public
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]
Cortex Dream

**Contact Email** [REQUIRED]
chenguodong@gmail.com

**Support URL / Email** [RECOMMENDED]
`https://github.com/oakvillechen/safe-unfollow-for-x/issues`

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.0.1 | 2026-11-26 | Added manual language switcher (`Auto / EN / 中文`) in the toolbar popup with live in-page panel re-rendering. | Draft |
| 1.0.0 | 2026-11-26 | Submitted to CWS (Item ID: pobnhldafmodhcamipllolgiboickahg). | Pending review |

## Review Notes

### Known Issues / Limitations
- Only activates UI on the user's own `x.com/<handle>/following` page (automatically hidden on all other pages).
- Never acts without explicit user initiation ("Start" or user-scheduled time).
- Zero remote code, zero external network requests, zero analytics.
