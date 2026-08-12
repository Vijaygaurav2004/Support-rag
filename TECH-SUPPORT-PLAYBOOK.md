# Pocket Tech Support — Onboarding & Playbook

**For:** New tech-support / community agent (Vic)
**Maintained by:** Vijay / Pocket Support Team
**Last updated:** 2026-08-12

This is your one-stop guide to triaging and resolving Pocket tech tickets. Read it once end-to-end, then keep it open while you shadow live tickets. Everything here is grounded in how we actually handle real customer conversations.

---

## 1. The job in one paragraph

Customers email us when something about their Pocket device or app isn't working. Our job is to reply **fast, warm, accurate, and human** — give real troubleshooting steps grounded in how Pocket actually behaves, never invent features or policies, keep a human in the loop, and know when to escalate instead of guessing. A great reply solves the problem in the fewest steps and leaves the customer feeling looked after.

**What Pocket is:** a wearable, precision-milled aluminum device that sticks to the back of your phone, captures conversations/meetings/thoughts, and turns them into transcripts, summaries, action items, and mind maps via AI. It works with iOS, Android, a web app (app.heypocket.com), and a desktop app (macOS/Windows).

---

## 2. Where everything lives (your tools)

| Tool | What it's for | Link |
|---|---|---|
| **Helper inbox** | Where all support tickets arrive and are answered | https://helper-pocket.vercel.app |
| **AI Draft Tool** | Paste a customer message → get a grounded draft reply to review & edit | https://support-rag.vercel.app |
| **Official docs** | Source of truth for features & how-tos | https://docs.heypocketai.com |
| **Setup guide** | Customer-facing setup walkthrough | https://guide.heypocket.com |
| **Feedback board** | Where feature requests go (customers upvote) | https://feedback.heypocket.com |
| **Community** | Forum, announcements | https://community.heypocket.com |
| **Internal KB files** | Our curated troubleshooting knowledge (`rag/knowledge/*.txt`) | in this repo |

**Golden rule for the AI Draft Tool:** it gives you a *draft*, not a final answer. Always read it, verify the facts against this playbook/the docs, and edit for tone before sending. If it says something you can't verify, don't send it.

---

## 3. Triage — how tickets are categorized

Every conversation in Helper is sorted into an **issue group**. Tech is group 4, but you'll see all of these:

| ID | Group | Yours to handle? |
|---|---|---|
| 4 | **TECH_SUPPORT** | ✅ Your main queue |
| 6 | FAQ (General Questions) | ✅ Often overlaps |
| 5 | SUBSCRIPTION | ⚠️ Tech-adjacent (login/email/plan) |
| 3 | ORDER_MANAGEMENT | ↪️ Usually ops, but order+device combos come to us |
| 1 | LOGISTICS (Shipping & Delivery) | ↪️ Ops |
| 2 | RETURNS_REPLACEMENTS (RMA) | ↪️ Human decision — never promise |
| 10 | CHARGEBACKS | ↪️ Ops/finance |
| 11 | NO_SUPPORT_NEEDED | Close politely |

**Triage flow for a new ticket:**
1. **Read the whole thread** (including any earlier replies). Don't answer the subject line — answer the actual problem.
2. **Identify the issue type** (see §5 playbooks). Many customers describe symptoms, not causes ("it's not working").
3. **Check for missing info** you'll need (phone model + OS, app version, firmware version, recording name, order number). Ask for it *with* your first troubleshooting steps, not instead of them.
4. **Decide:** can I resolve with known steps → do it. Is it a known bug → acknowledge + reassure. Do I not know / is it hardware/refund/account-ops → escalate.

---

## 4. Response style rules (mandatory)

1. Greet by name: **"Hey [Name],"** or **"Hi [Name],"** — never "Dear".
2. Warm, friendly, professional. Sound like a helpful human, not a robot or a corporate script.
3. Be concise but complete. Use **numbered steps** for troubleshooting.
4. Base every claim on real product behavior / this playbook / the docs. **Never invent** features, steps, links, or policies.
5. Keep replies under ~200 words unless detailed steps are needed.
6. Include links only when they add value.
7. End warmly: *"Let me know if this helps!"* or *"Happy to keep digging if that doesn't sort it."*
8. No boilerplate, no "What happens next" filler, no fake urgency.
9. When steps don't work, offer a screen recording/screenshot request or a call.
10. Sign off: **Best, Vijay / Pocket Support Team** (use your own name once you're live).

**Hard "never" rules:**
- ❌ Never promise refunds, replacements, or returns — those are human/ops decisions. ("I'll flag this for the team" is fine; "we'll replace it" is not.)
- ❌ Never give firmware/fix **timelines** unless engineering has confirmed one.
- ❌ Never ask for a video in your *first* reply for "won't turn on" — give steps first, video only if they fail.
- ❌ Never claim a feature exists if you can't verify it (e.g., there is **no** audio trim/split editor).

---

## 5. Troubleshooting playbooks (the top issues, by volume)

These are ordered roughly by how often they show up in real tickets. Each has: **symptom → what to ask/do → escalate if.**

### 5.1 Pairing / setup ("won't pair", "finish setting up", stuck on pairing)
The single most common category.
- Make sure Pocket is **blinking blue** (ready to pair). If not, hold the side button ~5s to power cycle.
- Turn Bluetooth ON and grant the app Bluetooth permission.
- Forget old "Pocket" entries in the phone's Bluetooth list, then re-pair from **inside the app**.
- Keep phone within 1–2 ft; move away from other Bluetooth devices; toggle Airplane Mode ON→OFF.
- Share the setup video when steps are unclear: https://youtube.com/shorts/zIL_gVTDQTU
- **Stuck solid blue but app won't advance:** force-close the app on *every* phone logged in → hardware reset (triple-press → hold while red blinks → release at breathing blue) → reopen and stay on the pairing screen.
- **Escalate if:** repeated resets + reconnects still stall.

### 5.2 Wi-Fi sync / "Quick Transfer" / "Sync Faster" stuck
- Keep the **app in the foreground**, phone close to Pocket, both Bluetooth + Wi-Fi ON.
- Disable **VPN, iCloud Private Relay, Low Data Mode, battery saver** while syncing.
- **iOS permission (top cause):** Settings → Pocket → allow **Bluetooth + Local Network** (Local Network is required for Quick Transfer's temporary Wi-Fi). **Android:** allow **Nearby devices + Location**.
- **Resync From Device:** app (Pocket connected) → three-dot menu on Home → *Resync From Device* → pick the recording → Resync.
- If Quick Transfer is stuck: leave the app open a minute → force-quit → restart Pocket (hold ~5s off, wait 10s, hold to turn on) → reconnect → retry.
- If the same file keeps failing over Wi-Fi → use normal Bluetooth sync, or **Pocket Web USB-C sync** (most reliable): app.heypocket.com in Chrome/Edge, USB Mode.
- Guide (iPhone): https://scribehow.com/viewer/Pocket_Wi-Fi_Sync_Troubleshooting_for_iPhone__bFnTB1VNRn2eTGDBAafGTw

### 5.3 Firmware update stuck (reaches 100% then resets to 0%, or "stuck at 0%")
- **iOS Option 1:** Settings → Wi-Fi → (i) next to home network → *Forget This Network* → run the Wi-Fi firmware update → when prompted to join "Pocket-…", tap Join and stay on that screen until done.
- **iOS Option 2:** Settings → Wi-Fi → (i) → toggle **Auto-Join OFF** during the update; turn back on after.
- **Android:** Settings → Apps → Pocket → Permissions → enable **Nearby devices + Local network**, then retry.
- If v6 shows installed but the UI still shows v3: it's a **UI bug** — fully restart the app.
- Guide (iPhone): https://scribehow.com/viewer/Pocket_Wi-Fi_Firmware_Update_Troubleshooting_for_iPhone__9_h32FQ0Q5aPISWoWMhgpw

### 5.4 Transcript / summary stuck, missing, or wrong
- **First fix — re-import:** app → Settings → Data → **"Look up Device Files"** → find the recording (date folders are UTC) → re-import. This regenerates from the on-device copy.
- Recordings live on the **device** and can be re-imported anytime (even past the 30-day cloud window).
- If stuck "queued" or looping: usually a temporary **transcription-provider issue on our side** — reassure the customer, note the team re-runs stuck jobs (often regenerates in ~10 min), and it's **not their fault**.
- Wrong transcript/speakers: confirm the right **mode** was used (see 5.6). Use **Speaker Management** (Settings → Summary) to fix/merge speaker names.
- **Slow summarizing:** short recordings can still complete after 30–40 min during queue delays. Reassure; re-import if truly stuck.
- **Escalate if:** re-import + rerun both fail → get the recording name, tag backend devs.

### 5.5 Device won't turn on / won't charge
**Give steps FIRST. Ask for a video only in a follow-up if they fail.**
1. Try a different **USB-C cable + wall adapter** (not a laptop port).
2. Charge **15–30 minutes** minimum.
3. While plugged in, press & hold the side button **20–25 seconds**.
4. Release, wait 5 seconds, press once.
- Debris in the USB-C port or a bad cable/adapter is a common cause.
- Only if it still fails → ask for a short video: device on power, holding the button 20+ sec, whether any light appears (upload to Drive/iCloud/Dropbox).
- **Escalate if:** confirmed no response after video → possible hardware fault (never promise a replacement; flag for the team).

### 5.6 Recording quality / modes (choppy audio, "didn't capture")
- **Verify the mode via the slider:**
  - **Slider DOWN = Conversation mode** — in-person; place Pocket on the table.
  - **Slider UP = Call mode** — phone calls; attach Pocket to the phone's back (MagSafe/ring).
- **Export the audio** (three-dot menu → Export audio) to check whether the raw audio is choppy (hardware) or only the transcript is wrong (transcription).
- Thick/padded cases can block the contact mic in Call mode.
- **Escalate if:** raw exported audio is consistently choppy → possible mic hardware issue.

### 5.7 Recording phone calls (Call mode, AirPods, no speakerphone)
- In **Call mode (slider up, attached to the phone)** the contact mic captures **both sides through the phone body** — **speakerphone is NOT required**.
- **AirPods / Bluetooth headphones will NOT work** — call audio routes to the headphones instead of through the phone, so Pocket can't hear the other person.
- For **computer** calls (Zoom/Teams/Meet) with headphones → use the **Pocket Desktop app** (captures system audio directly, no bot joins the call).
- After a call, slide **down** to Conversation mode (the Call-mode contact mic is ultra-sensitive and picks up surface noise if left on).

### 5.8 Account / login / subscription
- Subscriptions are tied to the **purchase email**, not the device. Have them sign in with the email used at checkout.
- **Apple Sign-In** can create a private-relay email that doesn't match the purchase email — check Settings → Profile for the actual account email.
- OTP not arriving: check spam/junk; tap "Resend code" after 30s.
- "This Pocket is already linked": usually after a phone migration → Settings → Unpair, or hardware reset to clear pairing, then re-pair with the correct email.
- Subscription not showing: confirm app email = purchase email, then the team assigns it on the backend.
- **Cancellations** happen through Apple App Store / Google Play, not inside the app.

### 5.9 Calendar
- **Google Calendar:** only personal **@gmail.com** works; **Google Workspace (custom domains) is not supported** — workaround: share the Workspace calendar to a personal Gmail, connect that.
- **Outlook Calendar:** **not supported** — point to the feedback board to upvote; don't promise it's coming.
- Google re-sync after remove/re-add is a **known bug** on our side.

### 5.10 App feature how-tos (quick answers)
- **Combine recordings:** Home → three-dot menu → *Combine Conversations* → pick 2+ → Combine. Originals are kept.
- **No trim/split/cut editor** exists — don't claim one does; Combine is the closest.
- **Word Dictionary:** Settings → Summary → Word Dictionary (Custom Words + Word Corrections; future recordings, under ~1 hr; not retroactive).
- **Pause/Resume:** needs firmware 1.8+. Double-press side button to pause (light turns **white**); single/double-press to resume; single-press stops.
- **Upload external audio:** Home → overflow → Upload Audio (MP3/WAV).
- **PDFs:** not transcribed — attach as *context* during a recording for a richer summary.
- **Cloud history:** 30 days on free/Core; **Pro = unlimited**. On-device recordings are kept and re-importable regardless.

---

## 6. Example tickets — question → reply → follow-up

Use these as tone/structure templates. Names are placeholders.

### Example A — Pairing
**Customer:** *"I just got my Pocket and it won't pair. The app doesn't see it. Help!"*

**Reply:**
> Hey Sam,
>
> Sorry for the hassle — let's get it paired. Please try these in order:
>
> 1. Hold Pocket's side button ~5 seconds until the light **blinks blue** (that means it's ready to pair).
> 2. On your phone, turn Bluetooth **on** and make sure the Pocket app has Bluetooth permission.
> 3. In your phone's Bluetooth list, tap "Forget" on any old "Pocket" entries, then pair again **from inside the Pocket app** (not the phone settings).
> 4. Keep the phone within a couple of feet and toggle Airplane Mode on→off.
>
> Here's a 30-second video in case any step is unclear: https://youtube.com/shorts/zIL_gVTDQTU
>
> Let me know how it goes and I'll take it from there!
>
> Best,
> Vijay / Pocket Support Team

**Follow-up (if it still won't pair):**
> Thanks for trying those, Sam. One more that usually does it: force-close the app, then triple-press Pocket's side button and hold while the light blinks red — release when it returns to breathing blue. Reopen the app, stay on the pairing screen, and select your Pocket. If it still stalls, could you send a short screen recording of the pairing screen? I'll dig in.

### Example B — Recording didn't capture a call
**Customer:** *"I recorded a phone call but nothing came through. I had it on the desk next to me."*

**Reply:**
> Hi Priya,
>
> Ah, that's the key detail — for **phone calls**, Pocket needs to be attached to the **back of your phone** with the slider **up** (Call mode). Its contact mic picks up the call through the phone body, so it has to be in firm contact — sitting on the desk won't capture the other person.
>
> You don't need speakerphone. Just: slider up → snap Pocket to the phone's back → start the recording. One note: Bluetooth headphones/AirPods won't work, since the call audio goes to them instead of through the phone.
>
> Give that a try on your next call and let me know if it captures both sides!
>
> Best, Vijay

### Example C — Transcript stuck "queued"
**Customer:** *"My recording has been stuck on 'queued for upload' for an hour."*

**Reply:**
> Hey Marcus,
>
> Thanks for flagging — good news is your audio is safe on the device. Two things:
>
> 1. Make sure you're on stable **Wi-Fi** (not just mobile data), then force-quit and reopen the app.
> 2. If it's still stuck, re-import it: app → Settings → Data → **Look up Device Files** → find the recording → re-import. That regenerates it fresh.
>
> If it's a "summarizing"/queued loop specifically, that's usually a temporary processing delay on our side — our team re-runs stuck jobs and they typically clear within ~10 minutes, so nothing you did wrong. If it hasn't cleared after that, send me the recording name and I'll get it re-run.
>
> Best, Vijay

### Example D — Won't turn on
**Customer:** *"My Pocket is completely dead. No lights, nothing. Is it broken?"*

**Reply:**
> Hi Dana,
>
> Let's try to revive it before assuming the worst — this is usually recoverable:
>
> 1. Use a **different USB-C cable and a wall adapter** (not a laptop USB port).
> 2. Leave it charging **15–30 minutes**.
> 3. While it's plugged in, press and hold the side button for **20–25 seconds**, then release, wait 5 seconds, and press once.
>
> Let me know if any light appears after that. If it's still totally dark, I'll have you send a quick video of the steps so we can dig deeper.
>
> Best, Vijay

*(Note: no video request in the first reply — steps first.)*

### Example E — Feature not available (Outlook)
**Customer:** *"How do I connect my Outlook calendar?"*

**Reply:**
> Hey Alex,
>
> Right now Pocket doesn't support Outlook Calendar yet — I don't want to send you chasing a setting that isn't there. You can upvote it here so you're notified when it ships: https://feedback.heypocket.com
>
> If you use Google or Apple Calendar too, those connect from the Calendar tab → Add Calendar. Happy to help set that up!
>
> Best, Vijay

---

## 7. Escalation — when to stop and hand off

Escalate (flag for the team / tag backend devs / route to ops) when:
- A **hardware fault** is confirmed after troubleshooting (+ video). → Never promise a replacement; ops decides.
- **Refund / return / replacement** is requested. → Acknowledge, try one last fix, collect order # + email, hand to ops.
- **Account/billing** actions only the backend can do (assign subscription, merge accounts, change purchase email).
- A **bug** you can reproduce or that multiple customers report → log it with the recording name + steps, tag backend devs.
- You **don't know** and can't verify. → *"Let me check with the team and get back to you"* beats guessing. Then actually follow up.

**Known-bug acknowledgment template:**
> "You've spotted a known issue — thanks for flagging. The team is already working on a fix and we'll let you know once it's live. In the meantime, updating to the latest build and restarting the app + device usually helps minimize it."

---

## 8. First-week plan (shadowing checklist)

- [ ] Read this playbook end-to-end + skim the official docs (docs.heypocketai.com).
- [ ] Get access to the Helper inbox and the AI Draft Tool.
- [ ] Watch Vijay handle 10–15 live tickets; note the triage decision each time.
- [ ] Draft replies for 5 tickets **without sending** — Vijay reviews before they go out.
- [ ] Handle 5 tickets solo with Vijay reviewing after.
- [ ] Learn the escalation paths (who/where for hardware, ops, billing, bugs).
- [ ] Bookmark the quick-reference links below.

---

## 9. Quick-reference links

| Resource | URL |
|---|---|
| Helper inbox | https://helper-pocket.vercel.app |
| AI Draft Tool | https://support-rag.vercel.app |
| Official docs | https://docs.heypocketai.com |
| Setup guide | https://guide.heypocket.com |
| Web app (Pocket Web / USB-C sync) | https://app.heypocket.com |
| Feedback board | https://feedback.heypocket.com |
| Community | https://community.heypocket.com |
| Pairing/setup video | https://youtube.com/shorts/zIL_gVTDQTU |
| Wi-Fi sync fix (iPhone) | https://scribehow.com/viewer/Pocket_Wi-Fi_Sync_Troubleshooting_for_iPhone__bFnTB1VNRn2eTGDBAafGTw |
| Firmware fix (iPhone) | https://scribehow.com/viewer/Pocket_Wi-Fi_Firmware_Update_Troubleshooting_for_iPhone__9_h32FQ0Q5aPISWoWMhgpw |
| Desktop app | https://heypocketai.github.io/Pocket-Desktop/ |
| Schedule a call | https://cal.com/bharat-soni-vvigwf/30min |

---

*This playbook mirrors our internal KB (`rag/knowledge/*.txt`) and the official docs. When they update, update this too. When in doubt: be warm, be accurate, don't guess, and keep a human in the loop.*
