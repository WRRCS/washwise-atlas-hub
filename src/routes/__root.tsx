import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { supabase } from "@/integrations/supabase/client";
import { Toaster } from "@/components/ui/sonner";
import { OfflineBanner } from "@/components/offline-banner";
import { AppSplash } from "@/components/app-splash";
import { LanguageProvider } from "@/lib/i18n";
import { installSelectableClicks } from "@/lib/text-selection";
import { PracticeBanner } from "@/components/practice-banner";
import { isPracticeUser } from "@/lib/practice";
import { setPracticeActive } from "@/lib/practice-mode";

type IOSSplash = { device: string; w: number; h: number; ratio: number; dw: number; dh: number };
const IOS_SPLASH: IOSSplash[] = [
  { device: "iphone-15-pro-max", w: 1290, h: 2796, ratio: 3, dw: 430, dh: 932 },
  { device: "iphone-15-pro",     w: 1179, h: 2556, ratio: 3, dw: 393, dh: 852 },
  { device: "iphone-14-plus",    w: 1284, h: 2778, ratio: 3, dw: 428, dh: 926 },
  { device: "iphone-14",         w: 1170, h: 2532, ratio: 3, dw: 390, dh: 844 },
  { device: "iphone-x",          w: 1125, h: 2436, ratio: 3, dw: 375, dh: 812 },
  { device: "iphone-xr",         w: 828,  h: 1792, ratio: 2, dw: 414, dh: 896 },
  { device: "iphone-8",          w: 750,  h: 1334, ratio: 2, dw: 375, dh: 667 },
  { device: "ipad-pro-12",       w: 2048, h: 2732, ratio: 2, dw: 1024, dh: 1366 },
  { device: "ipad-pro-11",       w: 1668, h: 2388, ratio: 2, dw: 834, dh: 1194 },
  { device: "ipad-mini",         w: 1536, h: 2048, ratio: 2, dw: 768, dh: 1024 },
];

const iosSplashLinks = IOS_SPLASH.flatMap((s) => [
  {
    rel: "apple-touch-startup-image",
    href: `/splash/${s.device}.png`,
    media: `(device-width: ${s.dw}px) and (device-height: ${s.dh}px) and (-webkit-device-pixel-ratio: ${s.ratio}) and (orientation: portrait)`,
  },
  {
    rel: "apple-touch-startup-image",
    href: `/splash/${s.device}-landscape.png`,
    media: `(device-width: ${s.dw}px) and (device-height: ${s.dh}px) and (-webkit-device-pixel-ratio: ${s.ratio}) and (orientation: landscape)`,
  },
]);

if (typeof window !== "undefined") {
  void import("../lib/sentry-browser").then((m) => m.initSentryClient());
}

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-medium text-foreground tracking-tight">404</h1>
        <h2 className="mt-4 text-xl font-medium text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          That page doesn't exist in WRRCS.com.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-foreground transition-colors hover:opacity-90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error: rawError, reset }: { error: unknown; reset: () => void }) {
  const error = rawError instanceof Error ? rawError : new Error(String(rawError));
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-medium tracking-tight text-foreground">
          Something went wrong
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Try again or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-foreground transition-colors hover:opacity-90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-lg border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "theme-color", content: "#ffffff", media: "(prefers-color-scheme: light)" },
      { name: "theme-color", content: "#0b0b0b", media: "(prefers-color-scheme: dark)" },
      { name: "color-scheme", content: "light dark" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
      { name: "apple-mobile-web-app-title", content: "WRRCS.com" },
      { name: "application-name", content: "WRRCS.com" },
      { name: "format-detection", content: "telephone=no" },
      { title: "WRRCS.com — Wash Rinse Repeat Cleaning" },
      { name: "description", content: "Internal field service management for WRRCS.com: jobs, scheduling, SOPs, invoicing." },
      { property: "og:title", content: "WRRCS.com — Wash Rinse Repeat Cleaning" },
      { property: "og:description", content: "Internal field service management for WRRCS.com: jobs, scheduling, SOPs, invoicing." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "twitter:title", content: "WRRCS.com — Wash Rinse Repeat Cleaning" },
      { name: "twitter:description", content: "Internal field service management for WRRCS.com: jobs, scheduling, SOPs, invoicing." },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&display=swap",
      },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "icon", type: "image/png", sizes: "32x32", href: "/favicon.png" },
      { rel: "apple-touch-icon", sizes: "180x180", href: "/wrrc-apple-touch-icon.png" },
      ...iosSplashLinks,
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  const [identity,setIdentity]=useState<string|null>(null);

  useEffect(() => {
    let previousUser: string | null | undefined;
    let previousPractice = false;
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      const userId = session?.user.id ?? null;
      const nowPractice = isPracticeUser(session?.user);
      setPracticeActive(nowPractice);
      if (event === "INITIAL_SESSION") { previousUser = userId; previousPractice = nowPractice; setIdentity(userId); return; }
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      // A first sign-in (null -> user) is not an account change: kept photos must survive a reload.
      const switchedAccount = previousUser !== null && previousUser !== undefined && previousUser !== userId;
      // Switching into or out of Practice Mode is the same administrator on the same phone:
      // their real phone alerts must keep arriving, so this device's alert registration is left alone.
      const practiceHop = switchedAccount && (nowPractice || previousPractice);
      if (event === "SIGNED_OUT" || switchedAccount) {
        if (!practiceHop) void import('@/lib/push-client').then(async m=>{
          await m.setMessagingOwner(null);
          const {clearLocalPushIdentity}=await import('@/lib/push-worker-registration');
          await clearLocalPushIdentity();
        });
        void queryClient.cancelQueries();
        queryClient.clear();
        window.localStorage.removeItem("atlas-offline-cache");
        if ('caches' in window) void caches.keys().then(keys=>Promise.all(keys.filter(key=>key==='atlas-pages'||key===`workbox-runtime-${window.location.origin}/`).map(key=>caches.delete(key))));
        // Stop sending for the account that left. Its unsent photos STAY on the phone, filed under that
        // cleaner only, and resume when the same cleaner signs back in; no other account can read them.
        void import("@/lib/photo-upload-queue").then(m => m.disposeAllPhotoQueues()).catch(() => {});
      }
      previousUser = userId;
      previousPractice = nowPractice;
      setIdentity(userId);
      router.invalidate();
      if (event !== "SIGNED_OUT") queryClient.invalidateQueries();
    });
    void import("@/lib/register-sw").then((m) => m.registerAppSW());
    return () => sub.subscription.unsubscribe();
  }, [router, queryClient]);

  useEffect(() => installSelectableClicks(), []);

  return (
    <QueryClientProvider client={queryClient}>
      <LanguageProvider>
        <Outlet key={identity ?? 'signed-out'} />
      </LanguageProvider>
      <PracticeBanner />
      <Toaster />
      <OfflineBanner />
      <AppSplash />
    </QueryClientProvider>
  );
}
