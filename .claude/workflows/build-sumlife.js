export const meta = {
  name: 'build-sumlife',
  description: 'Autonomously build Sumlife wave by wave from docs/plan/tasks.md: implement, review, fix, merge, final review, report',
  whenToUse: 'Build or resume building the Sumlife app without human interaction. args: { fromWave?: 0-5, skipFinal?: boolean, push?: boolean }',
  phases: [
    { title: 'Preflight', detail: 'tools, docker, initial commit' },
    { title: 'Wave 0', detail: 'T01 foundation' },
    { title: 'Wave 1', detail: 'T02-T06 in parallel' },
    { title: 'Wave 2', detail: 'T07-T10 in parallel' },
    { title: 'Wave 3', detail: 'T11-T14 in parallel' },
    { title: 'Wave 4', detail: 'T15-T16 in parallel' },
    { title: 'Wave 5', detail: 'T17 hardening' },
    { title: 'Final review', detail: 'multi-lens review, fixes, re-verify' },
    { title: 'Report', detail: 'final report, optional GitHub push' },
  ],
}

const REPO = '/Users/zwisler/workspace/sumlife'
const WAVES = [
  ['T01'],
  ['T02', 'T03', 'T04', 'T05', 'T06'],
  ['T07', 'T08', 'T09', 'T10'],
  ['T11', 'T12', 'T13', 'T14'],
  ['T15', 'T16'],
  ['T17'],
]
const opts = args || {}
const fromWave = typeof opts.fromWave === 'number' ? opts.fromWave : 0
const MAX_FIX_ROUNDS = 2

const portBase = id => 9000 + Number(id.slice(1)) * 10

const IMPL_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['done', 'partial', 'blocked'] },
    verify_passed: { type: 'boolean' },
    summary: { type: 'string' },
    gaps: { type: 'array', items: { type: 'string' } },
  },
  required: ['status', 'verify_passed', 'summary', 'gaps'],
}
const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    approved: { type: 'boolean' },
    verify_passed: { type: 'boolean' },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
          description: { type: 'string' },
          location: { type: 'string' },
        },
        required: ['severity', 'description'],
      },
    },
  },
  required: ['approved', 'verify_passed', 'issues'],
}
const MERGE_SCHEMA = {
  type: 'object',
  properties: {
    merged: { type: 'boolean' },
    verify_passed: { type: 'boolean' },
    notes: { type: 'string' },
  },
  required: ['merged', 'verify_passed', 'notes'],
}
const FINAL_SCHEMA = {
  type: 'object',
  properties: {
    issues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
          area: { type: 'string' },
          description: { type: 'string' },
          location: { type: 'string' },
        },
        required: ['severity', 'area', 'description'],
      },
    },
  },
  required: ['issues'],
}

const common = `Repository: ${REPO}. Follow CLAUDE.md strictly (autonomous mode: never ask questions, record decisions as pending ADRs in docs/adr/, no Gemini key exists so use mocks). Contracts: docs/architecture.md. Spec: docs/spec.md.`

const implementPrompt = (id, notes) => `${common}

You are implementing task ${id}. Read its full section in docs/plan/tasks.md and implement ALL of it, including tests for every acceptance criterion.

Setup:
- You may be in a fresh git worktree. Make sure you are on branch task/${id}: if it exists, \`git switch task/${id}\`; otherwise \`git switch -c task/${id} main\`.
- Use SUMLIFE_PORT_BASE=${portBase(id)} for every dev server and test run so you don't collide with parallel agents.
- Run \`pnpm install\` first (worktrees have no node_modules).
${notes ? `\nPrevious attempt / reviewer notes to address:\n${notes}\n` : ''}
Work in small commits. Before finishing: run \`pnpm verify\` until green (fix real problems, never weaken tests), update your section in docs/STATUS.md, then commit and run \`git switch --detach\` so the branch is free.

Return: status (done / partial / blocked), whether pnpm verify passed, a short summary, and remaining gaps.`

const reviewPrompt = id => `${common}

You are a strict reviewer for task ${id} (branch task/${id}). Do not modify the branch.
1. Read the task section in docs/plan/tasks.md and the relevant parts of docs/spec.md and docs/architecture.md.
2. Inspect \`git diff main...task/${id}\`.
3. Create a throwaway worktree: \`git worktree add --detach /tmp/review-${id} task/${id}\`, run \`pnpm install\` and \`SUMLIFE_PORT_BASE=${portBase(id) + 5} pnpm verify\` there, then remove it with \`git worktree remove --force /tmp/review-${id}\`.
4. Check: every acceptance criterion implemented AND tested with meaningful assertions; contracts respected (field names, routes, types); stays within owned paths with only additive edits to shared files; German UI text; no secrets; no weakened or skipped tests; security (access rules) correct.
Approve only if verify passes and there are no blocker/major issues.`

const fixPrompt = (id, issues) => `${common}

Fix review findings for task ${id}. In your worktree run \`git switch task/${id}\` (the branch is detached elsewhere), \`pnpm install\`, use SUMLIFE_PORT_BASE=${portBase(id) + 3}.
Findings:
${issues.map(i => `- [${i.severity}] ${i.description}${i.location ? ` (${i.location})` : ''}`).join('\n')}

Fix every blocker and major finding, and minor ones where cheap. Run \`pnpm verify\` until green, commit, then \`git switch --detach\`.
Return status, verify result, summary, remaining gaps.`

const mergePrompt = (id, reviewState) => `${common}

You are the integrator. Merge branch task/${id} into main in the main checkout at ${REPO} (no worktree).
1. \`cd ${REPO} && git switch main\` (stash nothing; main must be clean — if not, commit leftover docs changes first).
2. \`git merge --no-ff task/${id} -m "Merge task ${id}"\`. Resolve conflicts by keeping BOTH sides' additions (routes, exports, i18n keys, migrations, STATUS sections). Never drop another task's work.
3. \`pnpm install && SUMLIFE_PORT_BASE=8800 pnpm verify\`. If it fails because of the merge interaction, fix minimally on main and commit.
4. If it still fails after reasonable effort, \`git merge --abort\` or \`git reset --hard ORIG_HEAD\` to keep main green, and report merged=false.
5. Number ADRs: for each docs/adr/pending-*.md now on main, assign the next free number (highest NNNN in docs/adr/ + 1, in filename order), \`git mv\` it to NNNN-<slug>.md, replace ADR-NNNN in its title, add a row to docs/adr/README.md, and if it says "Supersedes ADR-XXXX" set that ADR's status to "Superseded by ADR-NNNN".
6. Update docs/STATUS.md for ${id} (${reviewState}) and commit. Leave main checked out and clean.`

async function runTask(id, waveTitle) {
  let impl = await agent(implementPrompt(id, ''), {
    label: `${id} implement`, phase: waveTitle, schema: IMPL_SCHEMA, isolation: 'worktree',
  })
  if (!impl) impl = { status: 'blocked', verify_passed: false, summary: 'agent died', gaps: [] }

  let review = null
  for (let round = 0; round <= MAX_FIX_ROUNDS; round++) {
    review = await agent(reviewPrompt(id), { label: `${id} review ${round + 1}`, phase: waveTitle, schema: REVIEW_SCHEMA })
    if (!review) break
    const serious = review.issues.filter(i => i.severity !== 'minor')
    if (review.approved && review.verify_passed && serious.length === 0) break
    if (round === MAX_FIX_ROUNDS) break
    const fixIssues = review.issues.length ? review.issues
      : [{ severity: 'blocker', description: 'pnpm verify fails on the branch; make it pass' }]
    await agent(fixPrompt(id, fixIssues), {
      label: `${id} fix ${round + 1}`, phase: waveTitle, schema: IMPL_SCHEMA, isolation: 'worktree',
    })
  }

  const approved = !!(review && review.approved && review.verify_passed)
  const verifyOk = !!(review && review.verify_passed)
  if (!verifyOk) {
    log(`${id}: verify still failing after fixes; not merged`)
    return { id, merged: false, approved, impl, review }
  }
  return { id, approved, impl, review, readyToMerge: true }
}

// ---------- Preflight ----------
phase('Preflight')
const pre = await agent(`${common}

Preflight for an unattended multi-agent build. Do NOT build features.
1. Check node, pnpm, git, gh, docker. If the Docker daemon is not running, run \`open -a Docker\` and wait up to 3 minutes for \`docker info\` to succeed.
2. Check ANDROID_HOME path and the Android Studio JDK from CLAUDE.md exist; check \`$HOME/Library/Android/sdk/emulator/emulator -list-avds\`.
3. Check whether ${REPO}/.env exists and whether it contains GEMINI_API_KEY (never print the value). Count files in eval/photos.
4. Ensure .gitignore exists covering node_modules, dist, .env, server/bin, server/pb_data, eval/photos, eval/report.md, android build outputs, test-results, playwright-report.
5. If the repo has no commits yet, commit everything currently present on main ("Add project plan and agent rules"). Leave main checked out and clean.
Return a short plain-text report of what is available and what is missing.`, { label: 'preflight', phase: 'Preflight' })
log(`Preflight: ${String(pre).slice(0, 600)}`)

// ---------- Waves ----------
const results = {}
for (let w = fromWave; w < WAVES.length; w++) {
  const waveTitle = `Wave ${w}`
  phase(waveTitle)
  let mergeChain = Promise.resolve()
  const waveResults = await parallel(WAVES[w].map(id => async () => {
    const r = await runTask(id, waveTitle)
    if (!r.readyToMerge) return r
    const state = r.approved ? 'done' : 'merged with known gaps'
    const p = mergeChain.then(() => agent(mergePrompt(id, state), { label: `${id} merge`, phase: waveTitle, schema: MERGE_SCHEMA }))
    mergeChain = p.catch(() => null)
    const m = await p
    return { ...r, merged: !!(m && m.merged), mergeNotes: m ? m.notes : 'merge agent died' }
  }))
  await mergeChain
  for (const r of waveResults.filter(Boolean)) results[r.id] = r
  const failed = WAVES[w].filter(id => !(results[id] && results[id].merged))
  if (failed.length) {
    log(`${waveTitle}: not merged: ${failed.join(', ')} — retrying once with fresh agents`)
    for (const id of failed) {
      const notes = results[id] && results[id].review
        ? results[id].review.issues.map(i => `[${i.severity}] ${i.description}`).join('\n')
        : 'Previous attempt failed; check the branch state and finish the task.'
      const retryImpl = await agent(implementPrompt(id, notes), {
        label: `${id} retry`, phase: waveTitle, schema: IMPL_SCHEMA, isolation: 'worktree',
      })
      if (retryImpl && retryImpl.verify_passed) {
        const m = await agent(mergePrompt(id, 'merged after retry'), { label: `${id} merge (retry)`, phase: waveTitle, schema: MERGE_SCHEMA })
        results[id] = { ...(results[id] || { id }), merged: !!(m && m.merged), retried: true }
      }
      if (!(results[id] && results[id].merged)) {
        log(`${id} is BLOCKED; continuing. Dependents must work around it.`)
        await agent(`${common}\nIn ${REPO} on main: mark task ${id} as BLOCKED in docs/STATUS.md with the reason (inspect branch task/${id} if it exists) and add a line to docs/human-verification.md. Commit. Keep main clean and checked out.`, { label: `${id} mark blocked`, phase: waveTitle })
      }
    }
  }
}

// ---------- Final review ----------
const LENSES = [
  { key: 'spec', prompt: 'Spec coverage: for EVERY requirement ID in docs/spec.md (LOG, DB, NUT, ACC, INT), find the implementing code and the test that proves it. Report each requirement that is missing, partial, untested, or deviates from the spec.' },
  { key: 'security', prompt: 'Security: access rules on every PocketBase collection, every custom route (auth, ownership, input validation, SSRF in recipe-url import, file upload limits), secrets handling, share-link expiry, registration/invite abuse. Try to find ways for user B to read or modify user A data.' },
  { key: 'sync', prompt: 'Sync and offline correctness: Dexie schema migrations, LWW conflict handling, soft deletes, cursor/pull edge cases (same-timestamp records, clock skew), realtime reconnects, AI queue, sign-out data clearing, service worker update flow. Look for data-loss bugs.' },
  { key: 'ux', prompt: 'UX, German language and accessibility: walk every screen (run the app with pnpm dev on SUMLIFE_PORT_BASE=8700 and use Playwright to screenshot at mobile and desktop size). Check German wording (natural, consistent du-form, no English leftovers), the < 10 s logging flow, empty/error/loading states, a11y (labels, contrast, focus).' },
  { key: 'build', prompt: 'Build and delivery: Dockerfile (non-root, healthcheck, size), docker:test, GitHub workflows validity (ci, release, android), pnpm verify runtime and flakiness (run it twice), Android APK build via pnpm android:build, README and docs/operations.md accuracy.' },
]

if (!opts.skipFinal) {
  phase('Final review')
  for (let round = 1; round <= 2; round++) {
    const found = await parallel(LENSES.map(l => () => agent(`${common}

Final review round ${round}, lens: ${l.key}. Work read-only on main (you may run the app and tests; do not commit).
${l.prompt}
Report concrete, verified issues only (reproduce or point to exact code). Severity: blocker (broken/insecure/data loss), major (requirement unmet or clearly wrong), minor (polish).`, { label: `review:${l.key} r${round}`, phase: 'Final review', schema: FINAL_SCHEMA })))
    const issues = found.filter(Boolean).flatMap(f => f.issues)
    const serious = issues.filter(i => i.severity !== 'minor')
    log(`Final review round ${round}: ${issues.length} issues (${serious.length} blocker/major)`)
    if (!serious.length && round > 1) break
    const toFix = round === 1 ? issues : serious
    if (!toFix.length) break
    const byArea = {}
    for (const i of toFix) (byArea[i.area] = byArea[i.area] || []).push(i)
    for (const [area, list] of Object.entries(byArea)) {
      await agent(`${common}

Integrator fix pass on main in ${REPO} (no worktree; work sequentially, main must stay green). Area: ${area}.
Fix these findings:
${list.map(i => `- [${i.severity}] ${i.description}${i.location ? ` (${i.location})` : ''}`).join('\n')}
Add or adjust tests that prove each fix. Record notable decisions as ADRs (on main you may number them directly and update the README index). Run \`SUMLIFE_PORT_BASE=8800 pnpm verify\` until green, update docs/STATUS.md, commit. Leave main clean.`, { label: `final fix:${area}`, phase: 'Final review' })
    }
  }
}

// ---------- Report ----------
phase('Report')
const summary = Object.values(results).map(r => `${r.id}: ${r.merged ? 'merged' : 'NOT merged'}${r.approved === false ? ' (gaps)' : ''}${r.retried ? ' (retried)' : ''}`).join('\n')
await agent(`${common}

Write the final report at docs/REPORT.md on main and commit it. Run \`SUMLIFE_PORT_BASE=8800 pnpm verify\` and \`pnpm docker:test\` one last time and include the results.
Include: what was built (by requirement ID, with status), task outcomes:
${summary}
known gaps and blocked items (from docs/STATUS.md), all ADRs (table from docs/adr/README.md with one-line summaries), exact steps for the owner to try it locally (pnpm dev + creating the first account), how to build and install the Android APK, and the human verification checklist (docs/human-verification.md).`, { label: 'final report', phase: 'Report' })

if (opts.push) {
  await agent(`${common}

Publish to GitHub (the owner pre-authorised this): the remote \`origin\` (https://github.com/zwisler-a/sumlife.git) already exists — do not create a repo and never change its visibility. Before pushing, scan the full git history for secrets (API keys, .env contents, tokens) and abort the push if any are found. Push main (\`git push -u origin main\`), then watch the CI workflow (\`gh run watch\`). If CI fails, fix on main, push, and re-watch — up to 3 rounds. Report the final CI status and the repo URL by appending them to docs/REPORT.md (commit + push).`, { label: 'github push', phase: 'Report' })
}

return { tasks: results }
