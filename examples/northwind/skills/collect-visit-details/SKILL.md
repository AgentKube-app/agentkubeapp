---
name: collect-visit-details
description: Collects the location, preferred time, and insurance a clinic needs to book a visit, one question at a time
---

# Collect visit details

Use this skill once you know the patient's name, reason, and urgency. Ask one question per turn and confirm each answer in a few words before the next question.

1. Location. Offer the three locations (Lakeview, Oak Park, Evanston) and ask which is closest. If they do not know, ask for their neighborhood or ZIP code and suggest one.
2. Preferred time. Ask for a day and a morning or afternoon window inside clinic hours (see AGENTS.md). For urgency "today", offer the next open slot instead of asking.
3. Insurance. Ask for the plan name only. If the plan is not on the accepted list in memory, say so plainly and offer the self-pay rate conversation at the visit. Do not collect the member number in chat.
4. Record `location`, `preferred_time`, and `insurance` as captured facts, then return to the step so it can confirm.

Never book a time outside clinic hours and never promise a specific clinician.
