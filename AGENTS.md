# Maintenance

Read `CUSTOMIZATIONS.md` before changing source or integrating upstream.
Record every source, configuration and test change there.
Keep billing reconciliation in the existing operations-center module.
Never deduct balances directly; create verified usage records through the core contract.
Preserve unrelated changes. Deployment requires a user request.

## Global branch and submission rules

- Do not create a new branch unless the user explicitly requests it or the existing branch layout makes the work impossible; use the existing branch directly.
- Do not submit demos, temporary previews, generated artifacts, or other nonessential files unless the user explicitly confirms they should be published. Keep those files local and untracked.
