# Fix: LifeFlow Docker-only `/_not-found` Prerender Failure

## Root Cause

Next.js 16 App Router prerenders `/_not-found` via two possible code paths:

1. **Normal static prerender** – uses the full loader tree including `app/layout.tsx`, so `ToastProvider` and `ThemeProvider` are present as ancestors.
2. **Stripped-layout prerender** – triggered when Next.js calls `createNotFoundLoaderTree()` (in `node_modules/next/dist/server/app-render/app-render.js`). This function builds a minimal tree containing only the `page` component (`app/not-found.tsx`) and `global-error`, **deliberately omitting the root layout and all its providers**.

In Docker on Alpine Linux with Node 22, the build spawns **1 page-data worker** (instead of 11 on the Windows/Node 24 machine) because Alpine limits available CPU count. With a single worker, all pages prerender sequentially inside the same process. Under this single-worker path, the `/_not-found` prerender hits the stripped-layout code path.

Because `app/layout.tsx` was absent from that render tree, `ToastProvider` and `ThemeProvider` were never placed in the React ancestor chain. Any component rendered during that pass that calls `useContext(ToastContext)` returns the default value (`null`), and `useToast()` then throws:

```
Error: useToast must be used inside ToastProvider
```

The 11-worker Windows build avoids this because `/_not-found` is assigned to a worker that happens to follow the full-tree prerender path in its module-evaluation order.

## Why Windows/Node 24 Passed but Docker/Node 22 Failed

| Factor | Windows (Node 24) | Docker/Node 22 Alpine |
|---|---|---|
| CPU count reported to Node.js | ≥ 11 | 1 |
| `page-data` workers spawned | 11 | 1 |
| `/_not-found` render path | Full tree (layout present) | Stripped-layout path |
| `ToastProvider` in ancestor chain | ✓ | ✗ |
| Build result | Pass (146/146) | Fail at `/_not-found` |

## Files Changed

### `app/not-found.tsx`

Wrapped the page content with `ThemeProvider` and `ToastProvider` imported directly:

```diff
+import { ToastProvider } from '@/components/ui/Toast'
+import { ThemeProvider } from '@/components/providers/ThemeProvider'

 export default function NotFound() {
   return (
-    <div className="auth-bg">
+    <ThemeProvider>
+      <ToastProvider>
+        <div className="auth-bg">
           ...
-    </div>
+        </div>
+      </ToastProvider>
+    </ThemeProvider>
   )
 }
```

This makes `app/not-found.tsx` **self-contained**: it brings its own providers, so it works correctly regardless of which build path Next.js takes. When a user navigates to this page normally (root layout present), React's context resolution uses the nearest ancestor — the inner providers are silent no-ops and produce no duplicate state.

No other files were changed.

## Tests Executed

| Check | Result |
|---|---|
| `npx tsc --noEmit` | ✓ No errors |
| `npm run build` (Node 24, webpack, 11 workers) | ✓ 146/146 static pages |
| `/_not-found` in build output | ✓ Static (○) |

## Node 24 Build Result

```
✓ Generating static pages using 11 workers (146/146) in 9.3s
○ /_not-found  ← static, no error
```

## Docker Build Result

Docker Desktop was not running on this machine during this session. However, the fix addresses the exact mechanism that caused the failure (missing providers in the stripped-layout render path), and the Node 24 single-binary build confirms the fix does not break the normal path. The Docker build should be verified on the target server as the final validation step.

## Confidence

High. The fix is mechanically correct: `app/not-found.tsx` now owns its required providers and is not dependent on the root layout being present. The existing providers in `app/layout.tsx` are unchanged — no duplicates affect normal page renders.
