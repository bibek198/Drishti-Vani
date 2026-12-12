# Drishti-Vani privacy notice

Notice version: `2026-12-v1` (matches `CONSENT_VERSION` in `src/engine/privacy/consent.ts`).
If this notice changes, the version changes and the app asks for consent again.

> Draft for review. It describes what the code does today. It is not legal advice: have it
> reviewed before a public release, and fill in the contact fields at the end.

## In one line

Drishti-Vani works on your phone. It only sends something to the cloud when you ask a question
that needs it, and only after you agree. Even then it sends one picture with faces blurred, plus
your question, and nothing is kept.

## What stays on your phone

| Data                                           | Why                                                                    | How long                                          |
| ---------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------- |
| Live camera frames                             | Finding objects and warning about danger (vehicles, stairs, obstacles) | Not saved. Each frame is processed and dropped    |
| Objects seen and places you name ("mera ghar") | Answering "Mera phone kahan rakha tha?" and "Main kahan hoon?"         | Kept encrypted on the phone until you delete them |
| Your last 3 questions and answers              | Follow-up questions ("aur uske left mein?")                            | Until you close the app                           |
| Compass direction and rough location           | Directions that stay correct when you turn, and recognising places     | Location is saved only with a place you name      |
| Your consent choice                            | Remembering your answer                                                | Until you change it                               |

People and vehicles are never saved in memory.

## What goes to the cloud, and only after you agree

When you ask something the phone cannot answer by itself, such as reading a note, a medicine
strip or a sign, the app sends:

- **one camera picture**, with every face pixelated on the phone _before_ the picture is created.
  If the face blur cannot run, the picture is **not sent** at all;
- **your question**, plus a short list of objects nearby, the place name and your last 3 questions.

If your phone has no voice for your language, the **text of a reply or an alert** (never a
picture) is also sent, so it can be spoken in a natural voice by Sarvam. Without your consent the
phone's own voice is used instead.

These go to the Drishti-Vani server, which passes them to Google's Gemini model (or Sarvam, for
speech) and returns the answer. The server does not store or log pictures or questions, and it tells browsers not to
cache its answers (`Cache-Control: no-store`).

**Before production:** check Google's Gemini API terms on how request data may be used. The
free and paid tiers differ. Use the setting that keeps data out of model training.

## ID documents are never uploaded

If your question is about reading a document, the phone first reads the text **itself**. If it
finds an **Aadhaar** number (checked with the Verhoeff checksum), an Aadhaar **VID** or a **PAN**,
or words such as "Aadhaar" or "Income Tax Department", it does not upload anything. It answers
on the phone instead, reading only the last 4 digits aloud.

## Your choices

- **Give consent:** on first use, the app reads this notice aloud. Say **"haan"** or press
  **Allow** to turn on cloud reading. Until then, cloud reading stays off; everything else works.
- **Withdraw consent:** say **"cloud band karo"** (or "cloud off" / "क्लाउड बंद करो"), or use
  Settings → Privacy. Cloud reading stops at once.
- **Delete memory:** say **"Drishti, sab bhool jao"**, then **"haan"** to confirm. To delete one
  place, ask Drishti to forget that place.
- **Privacy curtain:** pauses the camera and danger detection, and forgets what was just seen.

## Hindi summary

Drishti-Vani aapke phone par hi kaam karta hai. Camera ki tasveer, yaad rakhi cheezein aur jagah
phone mein hi encrypted rehti hain. Cloud par sirf tab jaata hai jab aap sawaal poochhte hain aur
aapne "haan" kaha ho. Tab bhi chehre dhundhle karke ek tasveer aur aapka sawaal jaata hai, aur
kuch save nahi hota. Aadhaar ya PAN card kabhi upload nahi hota. Cloud band karne ke liye boliye
"cloud band karo". Sab yaad mitaane ke liye boliye "Drishti, sab bhool jao".

## Contact

- Data fiduciary (organisation name): `TODO`
- Grievance officer (name and email): `TODO`
- Address: `TODO`
