# Step 6: LMS integration (LTI 1.3)

Status: **postponed** (2026-12-03): not needed yet; revisit when a school asks to use TestMaker from its LMS · Written 2026-12-03 · Builds on steps 1–5

## Goal

Schools run courses in an LMS (Canvas, Moodle, Blackboard, D2L Brightspace…). Professors want to
add a TestMaker exam to an LMS course like any other activity, students to open it from there
without another login, and grades to land in the LMS gradebook by themselves.

LTI 1.3 (LTI Advantage) is the standard every major LMS supports:

| Piece | What it gives us |
|---|---|
| **Core launch** | A student clicks the activity in the LMS → TestMaker receives a signed message (who they are, which course and activity) → the exam opens. No TestMaker login. |
| **Deep Linking** | When adding the activity, the professor picks which TestMaker assignment it is, from inside the LMS. |
| **Assignment and Grade Services (AGS)** | TestMaker creates the gradebook column and sends each student's score. |
| **Names and Role Provisioning (NRPS)** | The LMS course roster: who should take it, and names for the gradebook. |

### Out of scope for step 6

Google Classroom (not LTI; its own API, could be a later step), LTI 1.1 (deprecated), grade
pass-back for paper exams (they can use the CSV), billing.

---

## How it fits what exists

- **A new identity method, "LMS"** (`students.identity = "lms"`): the student is whoever the LMS
  says (its user id `sub`, plus name and email when the LMS shares them). One attempt per LMS user,
  resumable from the LMS link on any device. Students never see a join code.
- **The assignment stays a TestMaker assignment.** An LMS activity points at one assignment; the
  window, time limit, practice mode, written answers and grading all work as now.
- **Grades flow out when they're final:** choice questions immediately on submit; exams with
  written answers once they're graded (by hand or by accepted AI suggestions). Regrades and
  changes are re-sent.

## Setup (per institution)

An owner/admin adds an **LMS connection** in Settings → Organization → *LMS*:

1. TestMaker shows the values the LMS admin needs: **login URL**, **launch URL**, **JWKS URL**
   (TestMaker's public key), **deep-linking URL**.
2. The LMS admin registers TestMaker as an LTI 1.3 tool and gives back: **issuer**, **client ID**,
   **deployment ID(s)**, and the LMS's **auth URL**, **token URL** and **keyset (JWKS) URL**.
3. Where the LMS supports **LTI Dynamic Registration** (Moodle 4.x, Canvas partly), the admin
   pastes one TestMaker URL instead and both sides fill themselves in.

TestMaker signs its messages with one **tool key pair**: the private key lives in an App Hosting
secret, the public part is served at `/api/lti/jwks`.

## Security

- Every launch is a signed JWT from the LMS: verified against the LMS's JWKS (cached, rotated),
  with issuer, audience (client ID), deployment ID, expiry and a one-time **nonce** checked; the
  OIDC `state` is tied to the browser with a short-lived cookie.
- LTI launches can only reach the student exam flow and deep linking; they never pass the
  professor signup gate.
- LMS launches open TestMaker in a **new window** (browsers block the cookies an iframe would
  need), which every major LMS supports.
- Grade calls use OAuth 2 client credentials signed with the tool key; tokens are cached and
  never stored in Firestore.

## Data model (additions)

```
orgs/{orgId}/lmsPlatforms/{platformId}   issuer, clientId, deploymentIds, authUrl, tokenUrl, jwksUrl, name
ltiLinks/{hash(issuer+deployment+resourceLinkId)}   assignmentId, orgId, lineItemUrl?, contextId
ltiNonces/{nonce}                         expiresAt   (one-time use; TTL policy)
assignments/{id}/attempts/{attemptId}    + lms: { issuer, sub, contextId }, gradeSync: { status, at, error? }
```

---

## Delivery: four parts (one PR each)

| Part | Content |
|---|---|
| 1 | **Platforms and launch:** LMS connections in Settings, tool key + JWKS, OIDC login + launch verification, "LMS" identity, student launch into a linked assignment (link pasted as a custom parameter for now). Tested against a **fake LMS** in the e2e suite that signs real LTI messages. |
| 2 | **Deep Linking:** the professor picks the assignment from inside the LMS (signing in to TestMaker in that window once). |
| 3 | **Grade pass-back (AGS):** line item per assignment, scores sent when final and re-sent on change, retries, a sync status per student and *Send grades again*. |
| 4 | **Roster and registration:** NRPS roster (who hasn't started, names), Dynamic Registration, and a real-LMS check with you (Moodle sandbox or your school's test course). |

---

## Decisions so far (2026-12-03)

- **Postponed.** No school has asked for LMS integration yet. Nothing was built and no tool key was
  created.
- When it's picked up: grades go to the LMS **automatically when final by default**, switchable per
  assignment to "only when I click *Send grades*"; and the tool key pair may be created as an App
  Hosting secret (`lti_private_key`).
- Still to find out then: which LMS the school uses.
