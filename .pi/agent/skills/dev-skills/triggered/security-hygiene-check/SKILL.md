---
name: security-hygiene-check
description: Privacy, PID/PII, credentials, secrets and confidential data before a commit. Use directly before each project commit, also amendments, merge commits, and commits that contain skill refinements. Use it after the final edits and staging, also if the user already gave permission to commit or push, and also if self-improvement is not enabled. Examine the candidate for leaks. Apply the disclosure policy of the project, and stop on findings that the policy does not cover.
metadata:
  category: triggered
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: finding findings missing staging working identifying -->

# Security hygiene check

**Event:** directly before you create a project commit. This includes amendments and merge commits.
- Do the check after the final edits and the staging, also for skill refinements.
- This gate does not depend on the setting for self-improvement.
- It applies also if the user already gave permission to commit or push.

1. **Read the disclosure policy.**
   - Keep `agents/scratch/security-policy.md` (or the scratch file that the project configured for this) as an allowlist in natural language, versioned in Git.
   - The allowlist says which information you can disclose, for which purpose, and under which conditions.
   - Describe each permission by its purpose. Do not list files, paths, globs or scanner rules that are exempt. You must be able to examine each file.
   - Record the scope that the user approved and the reason. Do not record the sensitive values.
   - If data already exists in the project, this is not consent.
   - If there is no policy, there are no exceptions. If permissions do not agree or are not clear, ask the user.
2. **Examine the candidate.**
   - Examine the exact proposed tree and the commit metadata, not only the diff of the working tree.
   - Search for these items:
     - personal identifying data (PID/PII);
     - private associations with projects;
     - local user paths;
     - credentials, tokens and private keys;
     - URLs that contain authentication;
     - confidential content.
   - Include the tracked scratch files, generated artifacts, and new files. `.gitignore` does not protect content that Git already tracks.
   - Use the local secret scanners that are available, and also a review of the context. Do not send content to an external scanner.
   - Keep these items separate from possible leaks: public attribution that is intentional, and examples that are clearly not real.
   - If you could not open or scan some parts, say so. Do not say that they are clean.
3. **Stop on findings that the policy does not cover.**
   - Apply a recorded permission only if the finding and its context clearly agree with it. Do not ask again for disclosures that the policy covers.
   - For findings that the policy does not cover, report the locations, the type of data and the extent of the exposure. Do not show the sensitive values.
   - Ask: "These items can disclose personal or sensitive information. Do you want to remove or redact them, exclude them from the commit, or keep them intentionally?"
   - Tell the user that this skill needs a decision before the commit.
   - Wait for an explicit disposition for each finding. Silence is not approval. An earlier general permission to commit or push is not approval.
   - Do not delete, unstage or keep marked content without a report.
   - If sensitive material is already in a commit, report this exposure separately. A removal from the new tree does not remove it from the history. Rotation or a change of the history needs a separate permission.
4. **Correct and examine again.**
   - Apply the disposition that the user selected.
   - Record permissions that you can use again in the policy, in the scope that the user approved.
   - Keep exceptions for one time separate from permanent permissions. Do not make a permission larger by inference.
   - Examine the final candidate before you let the permitted commit occur.
   - If its content or metadata change, examine it again.
   - An approval for one time covers only the findings that you reviewed. A permanent policy applies only in its recorded conditions.
   - Keep work that is not related.
   - If it is useful, record only clean decisions and the parts that you could not examine in the scratch notes that exist. Do not keep secret values.
   - A check that is not complete is still open. It is not a pass.

**Host connection:**
- The applicable `AGENTS.md` must make this check necessary before each project commit, apply the disclosure policy of the project, and give a link to this skill.
- The installation must put that instruction into the selected scope.
- This is a gate that the agent follows. It is not an installed Git hook. It does not stop commits that are made outside an agent that obeys it.

Example of a permanent permission:
"Public names of contributors and the email addresses that they selected for commit attribution can be in the Git metadata. This does not permit contact details in logs or datasets."
Record this only if the user approved it for the project.
