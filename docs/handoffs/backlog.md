# Backlog

Owned by the boss. Product-user feedback and test failures become items here.

## Now

## Next

## Done

## From security review 2 (accepted for v1, D11)
- C2 full fix: Edge Function signs (idea_id, body, vector) with an HMAC secret, `save_idea_embedding` checks it.
- N1: session-wide cap in `claim_idea_embedding` (about 300 a minute) and a usage alert.
- N2: grant EXECUTE from an explicit list of RPC names, and have test 01 assert that list.
- N4: host form hint "anonymous works best with 5+ people".
- N5: check membership before `not_found` in `cast_vote` and `retract_vote`.
- N6: size-capped body reader in `embed-idea`.
- N7 a to c: client broadcast denial test, anonymity check on all four broadcasts in `vote_race.mjs`.
- From D11 (QC1): multi-part emoji (zero-width joiner sequences) are rejected by the invisible-character rule. Fix later: allow U+200D when the idea still contains a visible character.
