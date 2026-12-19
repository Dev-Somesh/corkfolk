---
name: corkfolk-ui-accessibility
description: Accessibility, XSS sanitization, form validation, and motion rules for Corkfolk UI pages. Read before creating or editing HTML/CSS/JS pages.
---

# Corkfolk UI & Accessibility Rules

1. **XSS Hardening:** Escape all user-provided strings with `esc()` when building HTML templates (`innerHTML`) or prefer `textContent` / DOM creation. Validate image URLs with `safeImgUrl()` (allow only `https:` or safe `data:image/` URIs).
2. **Accessible Forms (Modern Web Guidance):**
   - Explicit `<label for="...">` before every control; format hints above inputs (`aria-describedby`).
   - Never use raw `:invalid` for errors on load; use `:user-invalid` / `:user-valid` with `aria-invalid` synced after `blur`/`invalid` and cleared on `input`.
   - Minimum `44px`–`48px` tap targets; `font-size: max(1rem, 1em)` on inputs.
3. **Dialogs & Disclosures:** Use native `<dialog>` with `.showModal()` for modals and native `<details>`/`<summary>` (never put headings inside `<summary>`).
4. **Motion:** Default to static state and opt into motion inside `@media (prefers-reduced-motion: no-preference)`. Provide a pause control for any persistent >5s animation.
5. **Focus & Landmarks:** Skip link to `#main-content`, one `<main>` and `<h1>` per page, visible `:focus-visible` outlines (`3px solid var(--ocean); outline-offset: 2px`).
