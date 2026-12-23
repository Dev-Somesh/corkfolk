# Design map

Every screen in `design/corkfolk.pen`, by page, with the code that builds it, who sees it and its launch phase. Generated from the design file on 23 Dec 2026.

- Plan and agent instructions: [plan/README.md](../plan/README.md)
- Decisions behind these screens: [DESIGN-DECISIONS.md](DESIGN-DECISIONS.md)
- Pages `00` to `13` are desktop and emails; `M01` to `M12` are the phone versions (390 wide). A desktop screen and its phone version share the same screen name.
- Phase is also in each screen name in Pen: `[Beta]`, `[After beta]`, `[Later]`.


## 00 Foundations

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Components | Foundation |  |  | `b4ub2` |
| Story Card | Foundation |  |  | `oaeQH` |
| Story Card Note | Foundation |  |  | `uQuxj` |
| System UI Kit | Foundation |  |  | `Z8ZZPc` |
| Public Chrome | Foundation |  |  | `w5gem` |
| Email Layout | Foundation |  |  | `vETbR` |
| Billing Components | Foundation |  |  | `TZTIg` |

## 01 Public

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Desktop / Public / Landing | Beta | index.html | signed out | `fiQuw` |
| Desktop / Public / Pricing | Later | pricing.html | signed out | `j8hO4X` |
| Desktop / Public / Early Access - Error | Beta | index.html | signed out | `n2v0fD` |
| Desktop / Public / Accounts Open Soon | Beta | index.html | signed out | `oT1qB` |
| Desktop / Public / Guide | Beta | guide.html | signed out | `Q4jmKN` |

## 02 Auth

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Desktop / Auth / Sign In - Email | Beta | login.html | signed out | `VN2Ot` |
| Desktop / Auth / Sign In - Code | Beta | login.html | signed out | `mNgFU` |
| Desktop / Auth / Sign In - Wrong Code | Beta | login.html | signed out | `w4XJJl` |
| Desktop / Auth / Sign In - Code Expired / Resend Cooldown | After beta | login.html | signed out | `vhCf7` |
| Desktop / Auth / Sign In - Too Many Attempts | Beta | login.html | signed out | `WoOeE` |
| Desktop / Auth / First Sign-In - Accept Terms | Beta | login.html | signed out | `NFasv` |
| Desktop / Auth / Terms Updated - Accept Again | After beta | login.html | signed out | `HFJfu` |
| Desktop / Auth / Account Suspended | After beta | login.html | signed out | `NMb9Q` |

## 03 Board & Map

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Desktop / Board & Map / Board | Beta | board.html | everyone with access | `qhVoe` |
| Desktop / Board & Map / Story Open | Beta | board.html | everyone with access | `F5XRLL` |
| Desktop / Board & Map / Board - Empty | Beta | board.html | everyone with access | `b8O6S` |
| Desktop / Board & Map / Map | Beta | map.html | everyone with access | `OuLLb` |
| Desktop / Board & Map / Map - No Places Yet | Beta | map.html | everyone with access | `AJrfo` |

## 04 Stories

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Desktop / Stories / Submit Story | Beta | submit.html | contributor, admin, owner | `z4d8m1` |
| Desktop / Stories / Story - Create | Beta | submit.html | contributor, admin, owner | `m2s2pP` |
| Desktop / Stories / Story - Uploading Photos | Beta | submit.html | contributor, admin, owner | `BkrwJ` |
| Desktop / Stories / Story - Upload Failed | Beta | submit.html | contributor, admin, owner | `KDdwm` |
| Desktop / Stories / Story - Person Is a Minor | Beta | submit.html | contributor, admin, owner | `fArd4` |
| Desktop / Stories / Story - Bot Check | Beta | submit.html | contributor, admin, owner | `W5XOX4` |
| Desktop / Stories / Story - Submitted | Beta | submit.html | contributor, admin, owner | `n375a` |
| Desktop / Stories / Story - Invite Link Dead | Beta | submit.html | contributor, admin, owner | `JqvxA` |
| Desktop / Stories / Story - Board Full | Beta | submit.html | contributor, admin, owner | `CTZpm` |
| Desktop / Stories / Story - Edit (Owner of story) | Beta | submit.html | contributor, admin, owner | `FaimJ` |
| Desktop / Stories / Story - Edit Denied (Member, someone else's story) | Beta | submit.html | contributor, admin, owner | `Pyv9r` |
| Desktop / Stories / Story Review Queue | Beta | admin.html | contributor, admin, owner | `V28LF` |
| Desktop / Stories / Story - Admin Actions | Beta | admin.html | contributor, admin, owner | `cY2FT` |
| Desktop / Stories / Story - Version History | Later | admin.html | contributor, admin, owner | `QgbzP` |
| Desktop / Stories / Story - Private Consent Record | Beta | admin.html | contributor, admin, owner | `wg9fT` |
| Desktop / Stories / Bulk Actions | Later | admin.html | contributor, admin, owner | `Mkiva` |

## 05 Workspace

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Desktop / Workspace / Workspace Home | Beta | workspace.html | owner, admin, contributor, viewer | `KMMV8` |
| Desktop / Workspace / Role View - Owner | Beta | workspace.html | owner, admin, contributor, viewer | `yVYcA` |
| Desktop / Workspace / Role View - Member | Beta | workspace.html | owner, admin, contributor, viewer | `CV6or` |
| Desktop / Workspace / Role View - Viewer | Beta | workspace.html | owner, admin, contributor, viewer | `kyGQe` |
| Desktop / Workspace / Role View - Super Admin Impersonating | After beta | workspace.html | owner, admin, contributor, viewer | `t2kGB` |
| Desktop / Workspace / Workspace Switcher Open | After beta | workspace.html | owner, admin, contributor, viewer | `n46VrC` |
| Desktop / Workspace / Workspace - Read Only | After beta | workspace.html | owner, admin, contributor, viewer | `agoMQ` |
| Desktop / Workspace / Workspace - Export | Later | workspace.html | owner, admin, contributor, viewer | `W97nge` |
| Desktop / Workspace / Workspace - Create | Beta | create.html | owner, admin, contributor, viewer | `hWACb` |
| Desktop / Workspace / Create Board | Beta | create.html | owner, admin, contributor, viewer | `XbrZT` |
| Desktop / Workspace / Board - Create | Beta | create.html | owner, admin, contributor, viewer | `hpSvS` |
| Desktop / Workspace / Board - Edit Settings | Beta | admin.html | owner, admin, contributor, viewer | `jhr52` |
| Desktop / Workspace / Board - Archive vs Delete | After beta | admin.html | owner, admin, contributor, viewer | `ZvRpq` |
| Desktop / Workspace / Board - Access | Later | admin.html | owner, admin, contributor, viewer | `rRtc6` |
| Desktop / Workspace / Board - Collaborators | Later | admin.html | owner, admin, contributor, viewer | `QLjSn` |

## 06 People & Roles

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Desktop / People & Roles / Members & Roles | Beta | admin.html | owner, admin | `abZGz` |
| Desktop / People & Roles / Member - Invite | Beta | admin.html | owner, admin | `GpWe3` |
| Desktop / People & Roles / Member - Change Role | Beta | admin.html | owner, admin | `W5OMUl` |
| Desktop / People & Roles / Member - Remove | Beta | admin.html | owner, admin | `e7srjD` |
| Desktop / People & Roles / Role - Create / Edit | After beta | admin.html | owner, admin | `q9rM8` |
| Desktop / People & Roles / Role - Delete | Later | admin.html | owner, admin | `cZjma` |
| Desktop / People & Roles / Permissions Matrix | After beta | admin.html | owner, admin | `oPnCu` |
| Desktop / People & Roles / Contributor Invite Link | Beta | admin.html | owner, admin | `lnpzv` |
| Desktop / People & Roles / Seats Full | After beta | admin.html | owner, admin | `d3Mdoq` |
| Desktop / People & Roles / Roles Locked by Plan | Later | admin.html | owner, admin | `tPQ8H` |
| Desktop / People & Roles / Accept Invite | Beta | accept-invite.html | owner, admin | `jlfFp` |
| Desktop / People & Roles / Invite - Signed Out | Beta | accept-invite.html | owner, admin | `rGNsX` |
| Desktop / People & Roles / Invite - Expired or Used | Beta | accept-invite.html | owner, admin | `MiQCm` |
| Desktop / People & Roles / Invite - Different Email | Beta | accept-invite.html | owner, admin | `Kppu1` |

## 07 Billing

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Desktop / Billing / Plan & Billing | Later | billing.html | owner (admins see read-only) | `G5QjQ` |
| Desktop / Billing / Checkout | Later | billing.html | owner (admins see read-only) | `exwjS` |
| Desktop / Billing / Invoices | Later | billing.html | owner (admins see read-only) | `wbukc` |
| Desktop / Billing / Downgrade Plan | Later | billing.html | owner (admins see read-only) | `SpB5U` |
| Desktop / Billing / Payment Failed - Grace Period | Later | billing.html | owner (admins see read-only) | `ttflM` |
| Desktop / Billing / Usage 80% Banner | After beta | billing.html | owner (admins see read-only) | `eZxVB` |
| Desktop / Billing / Limit Reached Modal | After beta | billing.html | owner (admins see read-only) | `j7v89` |
| Desktop / Billing / Feature Locked Upsell | Later | billing.html | owner (admins see read-only) | `pgJH1` |

## 08 Settings

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Desktop / Settings / Profile Settings | Beta | settings.html | every signed-in person; workspace sections owner/admin | `nnbwl` |
| Desktop / Settings / Notification Settings | After beta | settings.html | every signed-in person; workspace sections owner/admin | `LXNZG` |
| Desktop / Settings / Security & Sessions | After beta | settings.html | every signed-in person; workspace sections owner/admin | `pIyTH` |
| Desktop / Settings / Privacy & Data | After beta | settings.html | every signed-in person; workspace sections owner/admin | `z2St8V` |
| Desktop / Settings / Workspace Settings | After beta | settings.html | every signed-in person; workspace sections owner/admin | `dwk8T` |
| Desktop / Settings / Workspace Danger Zone | After beta | settings.html | every signed-in person; workspace sections owner/admin | `cnV3k` |
| Desktop / Settings / Notifications Panel | Later | settings.html | every signed-in person; workspace sections owner/admin | `E9nC9p` |

## 09 Super Admin

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Desktop / Super Admin / Super Admin | Beta | superadmin.html | super admin | `a8jc3` |
| Desktop / Super Admin / SA - Takedowns | Beta | superadmin.html | super admin | `p2M4gY` |
| Desktop / Super Admin / SA - Audit Log | Beta | superadmin.html | super admin | `lNcVY` |
| Desktop / Super Admin / SA - People | Beta | superadmin.html | super admin | `WssVb` |
| Desktop / Super Admin / SA - Workspace Detail | Beta | superadmin.html | super admin | `oJhGW` |
| Desktop / Super Admin / SA - Early Access | Beta | superadmin.html | super admin | `RwXMM` |
| Desktop / Super Admin / Workspace - Super Admin Edit | After beta | superadmin.html | super admin | `nmMsD` |

## 10 Consent & Takedown

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Desktop / Consent & Takedown / Consent - Review Request | After beta | consent.html | signed out (named person, requester); owner/admin | `k3M8w` |
| Desktop / Consent & Takedown / Consent - Thank You (Yes) | After beta | consent.html | signed out (named person, requester); owner/admin | `w938Qa` |
| Desktop / Consent & Takedown / Consent - Declined (No) | After beta | consent.html | signed out (named person, requester); owner/admin | `bde67` |
| Desktop / Consent & Takedown / Consent - Withdraw Later | After beta | consent.html | signed out (named person, requester); owner/admin | `l6T8d` |
| Desktop / Consent & Takedown / Consent - Link Expired | After beta | consent.html | signed out (named person, requester); owner/admin | `YvqUq` |
| Desktop / Consent & Takedown / Takedown Request | Beta | takedown.html | signed out (named person, requester); owner/admin | `M5aYVH` |
| Desktop / Consent & Takedown / Takedown - Too Many Requests | Beta | takedown.html | signed out (named person, requester); owner/admin | `GLRcg` |
| Desktop / Consent & Takedown / Owner - Takedown Notice | Beta | admin.html | signed out (named person, requester); owner/admin | `hEPdU` |

## 11 Help & Policies

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Desktop / Help & Policies / Help Center | After beta | help.html | everyone | `oKVze` |
| Desktop / Help & Policies / Help Article | After beta | help.html | everyone | `JDCBg` |
| Desktop / Help & Policies / Consent Guide | Beta | guide.html | everyone | `S72ll` |
| Desktop / Help & Policies / FAQ | After beta | help.html | everyone | `pMQBA` |
| Desktop / Help & Policies / Community Guidelines | Beta | guidelines.html | everyone | `Q7B2yp` |
| Desktop / Help & Policies / Acceptable Use & Cookies | Beta | cookies.html | everyone | `F4yTR` |
| Desktop / Help & Policies / Legal Page | Beta | privacy.html, terms.html | everyone | `W4E2c` |
| Desktop / Help & Policies / Contact & Support | Beta | contact.html | everyone | `IT7yc` |
| Desktop / Help & Policies / Changelog | Later | changelog.html | everyone | `GSIro` |

## 12 System States

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Desktop / System States / Error 404 | Beta | 404.html | everyone | `oYgCb` |
| Desktop / System States / Error 403 - No Access | Beta | shared error state | everyone | `LWk0c` |
| Desktop / System States / Error 500 - Something Broke | Beta | shared error state | everyone | `V0DVKk` |
| Desktop / System States / Maintenance | After beta | maintenance.html | everyone | `YmZB5` |
| Desktop / System States / Dialog Over Screen | Beta | shared dialog | everyone | `IIQMU` |

## 13 Emails

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Email / Sign-in Code | Beta | Neon Auth email template (set in Neon console) | see frame header | `jgJRx` |
| Email / Welcome | After beta | netlify/functions/_lib/email.ts | see frame header | `Hee7W` |
| Email / Workspace Invite | Beta | netlify/functions/_lib/email.ts | see frame header | `PSSwC` |
| Email / Invite Reminder | After beta | netlify/functions/_lib/email.ts | see frame header | `r0DhNm` |
| Email / Story Submitted | Beta | netlify/functions/_lib/email.ts | see frame header | `mM5Ll` |
| Email / New Story For Review | Beta | netlify/functions/_lib/email.ts | see frame header | `CyIrF` |
| Email / Story Published | Beta | netlify/functions/_lib/email.ts | see frame header | `AJStt` |
| Email / Changes Requested | Beta | netlify/functions/_lib/email.ts | see frame header | `v0Scm` |
| Email / Story Declined | Beta | netlify/functions/_lib/email.ts | see frame header | `wdqwO` |
| Email / Consent Request | After beta | netlify/functions/_lib/email.ts | see frame header | `lm21E` |
| Email / Consent Received | After beta | netlify/functions/_lib/email.ts | see frame header | `z3ST1r` |
| Email / Takedown Received | Beta | netlify/functions/_lib/email.ts | see frame header | `WTUzh` |
| Email / Takedown Notice To Owner | Beta | netlify/functions/_lib/email.ts | see frame header | `PwvWt` |
| Email / Takedown Resolved | Beta | netlify/functions/_lib/email.ts | see frame header | `h0MJrw` |
| Email / Role Changed | After beta | netlify/functions/_lib/email.ts | see frame header | `tqu4Z` |
| Email / Removed From Workspace | After beta | netlify/functions/_lib/email.ts | see frame header | `G3e0CO` |
| Email / Usage Alert 80 | Beta | netlify/functions/_lib/email.ts | see frame header | `HllGQ` |
| Email / Usage Alert Limit | Beta | netlify/functions/_lib/email.ts | see frame header | `hcUYB` |
| Email / Plan Receipt | Later | netlify/functions/_lib/email.ts | see frame header | `Xv5Tv` |
| Email / Weekly Digest | Later | netlify/functions/_lib/email.ts | see frame header | `VIWON` |
| Email / Early Access Confirmation | Beta | netlify/functions/_lib/email.ts | see frame header | `HfxMs` |
| Email / Early Access Invite | Beta | netlify/functions/_lib/email.ts | see frame header | `P1oed` |
| Email / Account Deleted | After beta | netlify/functions/_lib/email.ts | see frame header | `SRIcw` |
| Email / Payment Failed | Later | netlify/functions/_lib/email.ts | see frame header | `QFOgc` |
| Email / Grace Period Reminder | Later | netlify/functions/_lib/email.ts | see frame header | `K21Gt` |
| Email / Owner Uptime Alert | After beta | netlify/functions/_lib/email.ts | see frame header | `G6NL8b` |

## M01 Public

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Mobile / Public / Landing | Beta | index.html | signed out | `yi4AQ` |
| Mobile / Public / Pricing | Later | pricing.html | signed out | `d9aNN` |
| Mobile / Public / Early Access - Error | Beta | index.html | signed out | `pC8s2` |
| Mobile / Public / Accounts Open Soon | Beta | index.html | signed out | `yRpPD` |
| Mobile / Public / Guide | Beta | guide.html | signed out | `QveLW` |
| Mobile / Public / Menu (signed out) | Beta | index.html, header menu | signed out | `QB6Cm` |

## M02 Auth

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Mobile / Auth / Sign In - Email | Beta | login.html | signed out | `VHzkb` |
| Mobile / Auth / Sign In - Wrong Code | Beta | login.html | signed out | `ZuvUX` |
| Mobile / Auth / Sign In - Code Expired / Resend Cooldown | After beta | login.html | signed out | `DZWnz` |
| Mobile / Auth / Sign In - Too Many Attempts | Beta | login.html | signed out | `S7xim4` |
| Mobile / Auth / First Sign-In - Accept Terms | Beta | login.html | signed out | `V9FwPS` |
| Mobile / Auth / Terms Updated - Accept Again | After beta | login.html | signed out | `C1yFr` |
| Mobile / Auth / Account Suspended | After beta | login.html | signed out | `tUtRi` |
| Mobile / Auth / Sign In - Code | Beta | login.html | signed out | `wVjnl` |

## M03 Board & Map

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Mobile / Board & Map / Board | Beta | board.html | everyone with access | `CtNHm` |
| Mobile / Board & Map / Story Open | Beta | board.html | everyone with access | `Wscj6` |
| Mobile / Board & Map / Map | Beta | map.html | everyone with access | `zLRJF` |
| Mobile / Board & Map / Board - Empty | Beta | board.html | everyone with access | `Cev9c` |
| Mobile / Board & Map / Map - No Places Yet | Beta | map.html | everyone with access | `c14Di` |

## M04 Stories

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Mobile / Stories / Submit Story | Beta | submit.html | contributor, admin, owner | `a5Wdx` |
| Mobile / Stories / Story - Create | Beta | submit.html | contributor, admin, owner | `A9NC1` |
| Mobile / Stories / Story - Uploading Photos | Beta | submit.html | contributor, admin, owner | `nsRZ4` |
| Mobile / Stories / Story - Upload Failed | Beta | submit.html | contributor, admin, owner | `lHHfH` |
| Mobile / Stories / Story - Person Is a Minor | Beta | submit.html | contributor, admin, owner | `AI7Zm` |
| Mobile / Stories / Story - Bot Check | Beta | submit.html | contributor, admin, owner | `K3zqZ` |
| Mobile / Stories / Story - Submitted | Beta | submit.html | contributor, admin, owner | `P5OqJ5` |
| Mobile / Stories / Story - Invite Link Dead | Beta | submit.html | contributor, admin, owner | `vXX9Q` |
| Mobile / Stories / Story - Board Full | Beta | submit.html | contributor, admin, owner | `jUGkp` |
| Mobile / Stories / Story - Edit (Owner of story) | Beta | submit.html | contributor, admin, owner | `FgXiY` |
| Mobile / Stories / Story - Edit Denied (Member, someone else's story) | Beta | submit.html | contributor, admin, owner | `pbPqg` |
| Mobile / Stories / Story Review Queue | Beta | admin.html | contributor, admin, owner | `aZZFq` |
| Mobile / Stories / Story - Admin Actions - Delete Confirm | Beta | admin.html | contributor, admin, owner | `injtV` |
| Mobile / Stories / Story - Admin Actions | Beta | admin.html | contributor, admin, owner | `IKrPA` |
| Mobile / Stories / Story - Version History | Later | admin.html | contributor, admin, owner | `nC0iW` |
| Mobile / Stories / Story - Private Consent Record | Beta | admin.html | contributor, admin, owner | `KkAy0` |
| Mobile / Stories / Bulk Actions | Later | admin.html | contributor, admin, owner | `ZkkVg` |

## M05 Workspace

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Mobile / Workspace / Workspace Home | Beta | workspace.html | owner, admin, contributor, viewer | `J8qRaf` |
| Mobile / Workspace / Role View - Owner | Beta | workspace.html | owner, admin, contributor, viewer | `wmCNp` |
| Mobile / Workspace / Role View - Member | Beta | workspace.html | owner, admin, contributor, viewer | `v7m2DL` |
| Mobile / Workspace / Role View - Viewer | Beta | workspace.html | owner, admin, contributor, viewer | `AUeCs` |
| Mobile / Workspace / Role View - Super Admin Impersonating | After beta | workspace.html | owner, admin, contributor, viewer | `iOZVg` |
| Mobile / Workspace / Workspace Switcher Open | After beta | workspace.html | owner, admin, contributor, viewer | `h06vH` |
| Mobile / Workspace / Workspace - Read Only | After beta | workspace.html | owner, admin, contributor, viewer | `ZJink` |
| Mobile / Workspace / Workspace - Export | Later | workspace.html | owner, admin, contributor, viewer | `PI49Z` |
| Mobile / Workspace / Workspace - Create | Beta | create.html | owner, admin, contributor, viewer | `Z3JZ2e` |
| Mobile / Workspace / Create Board | Beta | create.html | owner, admin, contributor, viewer | `MfjvI` |
| Mobile / Workspace / Board - Create | Beta | create.html | owner, admin, contributor, viewer | `HIMmt` |
| Mobile / Workspace / Board - Edit Settings | Beta | admin.html | owner, admin, contributor, viewer | `A4fHP` |
| Mobile / Workspace / Board - Archive vs Delete | After beta | admin.html | owner, admin, contributor, viewer | `LUa0H` |
| Mobile / Workspace / Board - Access | Later | admin.html | owner, admin, contributor, viewer | `kPIMn` |
| Mobile / Workspace / Board - Collaborators | Later | admin.html | owner, admin, contributor, viewer | `ZOUQY` |
| Mobile / Workspace / Menu - Owner | Beta | workspace.html (mobile menu) | owner | `yxEDL` |
| Mobile / Workspace / Menu - Admin | Beta | workspace.html (mobile menu) | admin | `r9rkL` |
| Mobile / Workspace / Menu - Contributor | Beta | workspace.html (mobile menu) | contributor | `odayn` |
| Mobile / Workspace / Menu - Viewer | Beta | workspace.html (mobile menu) | viewer | `nE9Fz` |
| Mobile / Workspace / Menu - Super Admin | Beta | workspace.html (mobile menu) | super admin | `sUC8y` |

## M06 People & Roles

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Mobile / People & Roles / Members & Roles | Beta | admin.html | owner, admin | `XMTVB` |
| Mobile / People & Roles / Member - Invite | Beta | admin.html | owner, admin | `M0RtPZ` |
| Mobile / People & Roles / Member - Invite (CSV) | Later | admin.html | owner, admin | `UFA1b` |
| Mobile / People & Roles / Member - Change Role | Beta | admin.html | owner, admin | `ZZj19` |
| Mobile / People & Roles / Member - Remove | Beta | admin.html | owner, admin | `Bgbxb` |
| Mobile / People & Roles / Role - Create / Edit | After beta | admin.html | owner, admin | `C7D4z8` |
| Mobile / People & Roles / Role - Delete | Later | admin.html | owner, admin | `y91hVr` |
| Mobile / People & Roles / Permissions Matrix | After beta | admin.html | owner, admin | `f6JXra` |
| Mobile / People & Roles / Contributor Invite Link | Beta | admin.html | owner, admin | `S0fIW` |
| Mobile / People & Roles / Seats Full | After beta | admin.html | owner, admin | `O65F8` |
| Mobile / People & Roles / Roles Locked by Plan | Later | admin.html | owner, admin | `eymON` |
| Mobile / People & Roles / Accept Invite | Beta | accept-invite.html | owner, admin | `lbrZY` |
| Mobile / People & Roles / Invite - Signed Out | Beta | accept-invite.html | owner, admin | `kpcRp` |
| Mobile / People & Roles / Invite - Expired or Used | Beta | accept-invite.html | owner, admin | `TnlUr` |
| Mobile / People & Roles / Invite - Different Email | Beta | accept-invite.html | owner, admin | `VMEkB` |

## M07 Billing

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Mobile / Billing / Plan & Billing | Later | billing.html | owner (admins see read-only) | `nKn3o` |
| Mobile / Billing / Checkout | Later | billing.html | owner (admins see read-only) | `bfxT9` |
| Mobile / Billing / Invoices | Later | billing.html | owner (admins see read-only) | `p6El8e` |
| Mobile / Billing / Downgrade Plan | Later | billing.html | owner (admins see read-only) | `C05Ynl` |
| Mobile / Billing / Payment Failed - Grace Period | Later | billing.html | owner (admins see read-only) | `AMUxq` |
| Mobile / Billing / Usage 80% Banner | After beta | billing.html | owner (admins see read-only) | `LiCXk` |
| Mobile / Billing / Limit Reached Modal | After beta | billing.html | owner (admins see read-only) | `JBb89` |
| Mobile / Billing / Feature Locked Upsell | Later | billing.html | owner (admins see read-only) | `NHG1x` |

## M08 Settings

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Mobile / Settings / Settings Home | Beta | settings.html | every signed-in person; workspace sections owner/admin | `DfERA` |
| Mobile / Settings / Profile Settings | Beta | settings.html | every signed-in person; workspace sections owner/admin | `ZoBgO` |
| Mobile / Settings / Notification Settings | After beta | settings.html | every signed-in person; workspace sections owner/admin | `n4Zc0` |
| Mobile / Settings / Security & Sessions | After beta | settings.html | every signed-in person; workspace sections owner/admin | `Y9dBf` |
| Mobile / Settings / Privacy & Data | After beta | settings.html | every signed-in person; workspace sections owner/admin | `WZ8Zn` |
| Mobile / Settings / Workspace Settings | After beta | settings.html | every signed-in person; workspace sections owner/admin | `zcCel` |
| Mobile / Settings / Workspace Danger Zone | After beta | settings.html | every signed-in person; workspace sections owner/admin | `a9OYtT` |
| Mobile / Settings / Notifications Panel | Later | settings.html | every signed-in person; workspace sections owner/admin | `VhZjB` |

## M09 Super Admin

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Mobile / Super Admin / Super Admin | Beta | superadmin.html | super admin | `p8LEyV` |
| Mobile / Super Admin / SA - Takedowns | Beta | superadmin.html | super admin | `KI0Ic` |
| Mobile / Super Admin / SA - Audit Log | Beta | superadmin.html | super admin | `N43Hu` |
| Mobile / Super Admin / SA - People | Beta | superadmin.html | super admin | `Yye0i` |
| Mobile / Super Admin / SA - People - Suspend Sheet | After beta | superadmin.html | super admin | `CEeNf` |
| Mobile / Super Admin / SA - Workspace Detail | Beta | superadmin.html | super admin | `gOFuZ` |
| Mobile / Super Admin / SA - Early Access | Beta | superadmin.html | super admin | `F1EAow` |
| Mobile / Super Admin / Workspace - Super Admin Edit | After beta | superadmin.html | super admin | `oCnNF` |

## M10 Consent & Takedown

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Mobile / Consent & Takedown / Consent - Review Request | After beta | consent.html | signed out (named person, requester); owner/admin | `r0JcF` |
| Mobile / Consent & Takedown / Consent - Thank You (Yes) | After beta | consent.html | signed out (named person, requester); owner/admin | `wTwbI` |
| Mobile / Consent & Takedown / Consent - Declined (No) | After beta | consent.html | signed out (named person, requester); owner/admin | `pEQhV` |
| Mobile / Consent & Takedown / Consent - Withdraw Later | After beta | consent.html | signed out (named person, requester); owner/admin | `QsRQy` |
| Mobile / Consent & Takedown / Consent - Link Expired | After beta | consent.html | signed out (named person, requester); owner/admin | `Rs7tm` |
| Mobile / Consent & Takedown / Takedown Request | Beta | takedown.html | signed out (named person, requester); owner/admin | `sXUFx` |
| Mobile / Consent & Takedown / Takedown - Too Many Requests | Beta | takedown.html | signed out (named person, requester); owner/admin | `Go0DH` |
| Mobile / Consent & Takedown / Owner - Takedown Notice | Beta | admin.html | signed out (named person, requester); owner/admin | `s3jBi` |
| Mobile / Consent & Takedown / Consent - Ask a Question | After beta | consent.html | signed out (named person, requester); owner/admin | `xSMQV` |
| Mobile / Consent & Takedown / Takedown - Request Sent | Beta | takedown.html | signed out (named person, requester); owner/admin | `X2SyOQ` |

## M11 Help & Policies

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Mobile / Help & Policies / Help Center | After beta | help.html | everyone | `NdFYz` |
| Mobile / Help & Policies / Help Article | After beta | help.html | everyone | `H1QRNI` |
| Mobile / Help & Policies / Consent Guide | Beta | guide.html | everyone | `LGkUt` |
| Mobile / Help & Policies / FAQ | After beta | help.html | everyone | `gwagA` |
| Mobile / Help & Policies / Community Guidelines | Beta | guidelines.html | everyone | `sx9kk` |
| Mobile / Help & Policies / Acceptable Use & Cookies | Beta | cookies.html | everyone | `uYc7r` |
| Mobile / Help & Policies / Legal Page | Beta | privacy.html, terms.html | everyone | `nWwDJ` |
| Mobile / Help & Policies / Contact & Support | Beta | contact.html | everyone | `hCEd0` |
| Mobile / Help & Policies / Changelog | Later | changelog.html | everyone | `UpT1P` |

## M12 System States

| Screen | Phase | Code | Seen by | Node id |
|---|---|---|---|---|
| Mobile / System States / Error 404 | Beta | 404.html | everyone | `EulJi` |
| Mobile / System States / Error 403 - No Access | Beta | shared error state | everyone | `oC1Zr` |
| Mobile / System States / Error 500 - Something Broke | Beta | shared error state | everyone | `oGWQ3` |
| Mobile / System States / Maintenance | After beta | maintenance.html | everyone | `SgCEr` |
| Mobile / System States / Dialog Over Screen | Beta | shared dialog | everyone | `Njgk7` |
| Mobile / System States / Confirm Sheet - Delete Board | Beta | shared dialog | everyone | `Gn00T` |
| Mobile / System States / Confirm Sheet - Unsaved Changes | Beta | shared dialog | everyone | `GVh92` |
| Mobile / System States / Confirm Sheet - Session Expired | Beta | shared dialog | everyone | `K69D2` |
| Mobile / System States / Toasts | Beta | shared toast | everyone | `Q0KJW` |
