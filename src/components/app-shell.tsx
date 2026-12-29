import { PhotoCameraIndicator } from "./photo-assistance";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { myCapabilities } from "@/lib/entities.functions";
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  Briefcase, Calendar, Users, UserCog, Receipt, LogOut, Plus, Sparkles, ClipboardList, Bell, Plug, LayoutDashboard, BookOpen, Package, PackageOpen, FileText, Inbox, Building2, BarChart3, Bot, Shield, CreditCard, MessageSquare, Users2, CalendarClock, ClipboardCheck, Globe, Timer, ArrowLeft, HandCoins, PanelLeftClose, PanelLeftOpen, GraduationCap,
} from "lucide-react";
import { AiChat } from "@/components/ai-chat";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getUnreadCount } from "@/lib/sms.functions";
import { deletePushSubscription } from '@/lib/push.functions';
import { amIClientChatCapable, getClientChatUnread } from "@/lib/client-chat.functions";
import { useT } from "@/lib/i18n";
import { LanguageSetupDialog } from "@/components/language-setup-dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { setSidebarCollapsed, useSidebarCollapsed } from "@/lib/sidebar-preference";
import wrrcLogo from "@/assets/wrrc-logo.png.asset.json";
import { Calculator, FlaskConical } from "lucide-react";
import { toast } from "sonner";
import { enterPracticeMode } from "@/lib/practice.functions";
import { switchToPractice, usePracticeMode } from "@/lib/practice-mode";
import { useExitPractice } from "@/components/practice-banner";

const OWNER_NAV = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { to: "/jobs", label: "Jobs", icon: Briefcase },
  { to: "/calendar", label: "Schedule", icon: Calendar },
  { to: "/training", label: "Cleaner training", icon: GraduationCap },
  { to: "/timesheet", label: "Timesheet", icon: Timer },
  { to: "/payroll-summary", label: "Payroll Summary", icon: Calculator },
  { to: "/tips", label: "Tips", icon: HandCoins },
  { to: "/messages", label: "Messages", icon: MessageSquare },
  { to: "/client-chat", label: "Client chat", icon: MessageSquare },
  { to: "/client-drafts", label: "Message drafts", icon: FileText },
  { to: "/leads", label: "Leads", icon: Inbox },
  { to: "/clients", label: "Clients", icon: Users },
  { to: "/sops", label: "SOPs", icon: BookOpen },
  { to: "/employees", label: "Employees", icon: UserCog },
  { to: "/team", label: "Team", icon: Users2 },
  { to: "/inventory", label: "Inventory", icon: Package },
  { to: "/caddies", label: "Caddy supplies", icon: PackageOpen },
  { to: "/invoices", label: "Invoices", icon: Receipt },
  { to: "/reports", label: "Reports", icon: BarChart3 },
  { to: "/requests", label: "Requests", icon: ClipboardCheck },
  { to: "/settings/business", label: "Business profile", icon: Building2 },
  { to: "/settings/templates", label: "Templates", icon: FileText },
  { to: "/settings/notifications", label: "Notifications", icon: Bell },
  { to: "/settings/integrations", label: "Integrations", icon: Plug },
  { to: "/settings/ai", label: "AI Assistant", icon: Bot },
  { to: "/settings/billing", label: "Billing & plan", icon: CreditCard },
  { to: "/settings/language", label: "Language", icon: Globe },
] as const;

// Employees intentionally do NOT see /messages (client SMS inbox) or
// /clients (full CRM). "Team" replaces those with an internal-only roster
// and teammate messaging.
const EMPLOYEE_NAV = [
  { to: "/my-jobs", label: "My jobs", icon: ClipboardList },
  { to: "/calendar", label: "Schedule", icon: Calendar },
  { to: "/timesheet", label: "Timesheet", icon: Timer },
  { to: "/tips", label: "My tips", icon: HandCoins },
  { to: "/team", label: "Team", icon: Users2 },
  { to: "/caddies", label: "My caddy", icon: PackageOpen },
  { to: "/time-off", label: "Time off & swaps", icon: CalendarClock },
  { to: "/training", label: "Training", icon: GraduationCap },
  { to: "/sops", label: "SOPs", icon: BookOpen },
  { to: "/settings/language", label: "Language", icon: Globe },
] as const;

const SUPER_ADMIN_NAV_ITEM = { to: "/super-admin", label: "Platform console", icon: Shield } as const;

const AppShellNestingContext = createContext(false);

export function AppShell({ children }: { children: ReactNode }) {
  const alreadyInsideShell = useContext(AppShellNestingContext);
  if (alreadyInsideShell) return <>{children}</>;
  return (
    <AppShellNestingContext.Provider value={true}>
      <LanguageSetupDialog />
      <AppShellInner>{children}</AppShellInner>
    </AppShellNestingContext.Provider>
  );
}

function AppShellInner({ children }: { children: ReactNode }) {
  const t = useT();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const [profile, setProfile] = useState<{ full_name: string | null; email: string | null; role: string; isSuperAdmin: boolean } | null>(null);
  const collapsed = useSidebarCollapsed();

  useEffect(() => {
    (async () => {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) return;
      const [{ data: p }, { data: roles }] = await Promise.all([
        supabase.rpc("my_profile"),
        supabase.from("user_roles").select("role").eq("user_id", u.user.id),
      ]);
      const roleSet = new Set((roles ?? []).map((r: any) => r.role));
      const primary = roleSet.has("owner")
        ? "owner"
        : roleSet.has("manager")
          ? "manager"
          : roleSet.has("employee")
            ? "employee"
            : "employee";
      setProfile({
        full_name: (p as any)?.full_name ?? null,
        email: (p as any)?.email ?? u.user.email ?? null,
        role: primary,
        isSuperAdmin: roleSet.has("super_admin"),
      });
    })();
  }, []);

  // Practice Mode: one button for owners and managers, using their normal sign-in.
  const inPractice = usePracticeMode();
  const exitPracticeMode = useExitPractice();
  const enterPracticeFn = useServerFn(enterPracticeMode);
  const [switchingPractice, setSwitchingPractice] = useState(false);
  const canPractice = !!profile && profile.role !== "employee" && !inPractice;
  const startPractice = async () => {
    if (switchingPractice) return;
    setSwitchingPractice(true);
    try {
      const { tokenHash } = await enterPracticeFn();
      await switchToPractice(tokenHash);
      toast.success("You are in Practice Mode. Nothing here is sent, charged or saved to your real business.");
      navigate({ to: "/dashboard", replace: true });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not open Practice Mode right now.");
    } finally {
      setSwitchingPractice(false);
    }
  };

  const signOut = async () => {
    // A practice identity is never signed out on its own: leaving it returns to the real account,
    // and this phone's real alerts stay registered.
    if (inPractice) { await exitPracticeMode(); return; }
    const {getCurrentEndpoint,unsubscribeFromPush,setMessagingOwner}=await import('@/lib/push-client');
    const endpoint=await getCurrentEndpoint().catch(()=>null);
    await setMessagingOwner(null);
    if(endpoint)await deletePushSubscription({data:{endpoint}}).catch(()=>undefined);
    await unsubscribeFromPush().catch(()=>undefined);
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  };

  const unreadFn = useServerFn(getUnreadCount);
  const { data: unreadCount = 0 } = useQuery({
    queryKey: ["sms-unread-count"],
    queryFn: () => unreadFn(),
    enabled: !!profile,
    refetchInterval: 20_000,
  });

  const capsFn = useServerFn(myCapabilities);
  const capableFn = useServerFn(amIClientChatCapable);
  const { data: capable } = useQuery({
    queryKey: ["client-chat-capable"],
    queryFn: () => capableFn(),
    enabled: !!profile,
  });
  const clientChatCapable = !!capable?.capable;

  const clientChatUnreadFn = useServerFn(getClientChatUnread);
  const { data: clientChatUnread } = useQuery({
    queryKey: ["client-chat-unread"],
    queryFn: () => clientChatUnreadFn(),
    enabled: clientChatCapable,
    refetchInterval: 20_000,
  });
  const clientChatUnreadCount = clientChatUnread?.count ?? 0;

  const { data: caps } = useQuery({ queryKey: ["my-capabilities"], queryFn: () => capsFn(), enabled: profile?.role === "manager" });
  const primaryNav = (() => {
    if (profile?.role === "employee") {
      const base = [...EMPLOYEE_NAV] as Array<{ to: string; label: string; icon: any }>;
      if (clientChatCapable) {
        base.splice(2, 0, { to: "/client-chat", label: "Client chat", icon: MessageSquare });
      }
      return base;
    }
    // Owners see everything; a manager sees money and payroll items only when an owner switched them on.
    const all = OWNER_NAV as ReadonlyArray<{ to: string; label: string; icon: any }>;
    if (profile?.role !== "manager") return all;
    return all.filter((n) => (n.to !== "/invoices" || !!caps?.canFinance) && (n.to !== "/payroll-summary" || !!caps?.canPayroll));
  })();

  return (
    <>
      <div className={`${profile && profile.role !== "employee" ? "admin-layout" : ""} min-h-screen bg-clay-50 text-foreground selection:bg-brand/10 selection:text-brand`}>
      <div className="flex min-h-screen">
        <TooltipProvider delayDuration={150}>
        <aside
          className="app-sidebar hidden md:flex w-64 border-r border-border/60 flex-col bg-clay-100 shrink-0"
          data-collapsed={collapsed ? "true" : "false"}
          aria-label="Main navigation"
        >
          <div className={`sidebar-brand p-6 flex items-center gap-2 ${collapsed ? "justify-center" : ""}`}>
            {!collapsed && (
              <div className="px-2 min-w-0 flex-1">
                <img src={wrrcLogo.url} alt="Wash Rinse Repeat Cleaning Services" className="w-full h-auto object-contain" />
              </div>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => setSidebarCollapsed(!collapsed)}
                  aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                  aria-expanded={!collapsed}
                  aria-controls="app-sidebar-nav"
                  className="sidebar-toggle shrink-0 grid place-items-center size-9 rounded-lg border border-border bg-background text-foreground hover:bg-clay-200/60 transition-colors"
                >
                  {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">{collapsed ? "Expand sidebar" : "Collapse sidebar"}</TooltipContent>
            </Tooltip>
          </div>

          <nav id="app-sidebar-nav" className="sidebar-nav flex-1 px-4 space-y-1">
            {primaryNav.map((item) => {
              const active = pathname.startsWith(item.to);
              const Icon = item.icon;
              const badge = item.to === "/messages" ? unreadCount : item.to === "/client-chat" ? clientChatUnreadCount : 0;
              const label = t(item.label);
              const link = (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-label={collapsed ? label : undefined}
                  className={`sidebar-link relative flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                    active ? "bg-brand/5 text-brand font-medium" : "text-muted-foreground hover:bg-clay-200/50"
                  }`}
                >
                  <Icon className="size-4 shrink-0" />
                  {!collapsed && <span className="min-w-0 truncate">{label}</span>}
                  {badge > 0 && (collapsed ? (
                    <span className="absolute top-1 right-1 size-2 rounded-full bg-brand" aria-label={`${badge} unread`} />
                  ) : (
                    <span className="ml-auto bg-brand text-brand-foreground text-[10px] font-medium rounded-full px-1.5 py-0.5 min-w-[18px] text-center">
                      {badge > 99 ? "99+" : badge}
                    </span>
                  ))}
                </Link>
              );
              if (!collapsed) return link;
              return (
                <Tooltip key={item.to}>
                  <TooltipTrigger asChild>{link}</TooltipTrigger>
                  <TooltipContent side="right">{label}{badge > 0 ? ` (${badge > 99 ? "99+" : badge})` : ""}</TooltipContent>
                </Tooltip>
              );
            })}
            {profile?.isSuperAdmin && (() => {
              const link = (
                <Link
                  to={SUPER_ADMIN_NAV_ITEM.to}
                  aria-label={collapsed ? SUPER_ADMIN_NAV_ITEM.label : undefined}
                  className={`sidebar-link mt-4 flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors border-t border-border/60 pt-4 ${
                    pathname.startsWith(SUPER_ADMIN_NAV_ITEM.to)
                      ? "text-brand font-medium"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Shield className="size-4 shrink-0" />
                  {!collapsed && SUPER_ADMIN_NAV_ITEM.label}
                </Link>
              );
              if (!collapsed) return link;
              return (
                <Tooltip>
                  <TooltipTrigger asChild>{link}</TooltipTrigger>
                  <TooltipContent side="right">{SUPER_ADMIN_NAV_ITEM.label}</TooltipContent>
                </Tooltip>
              );
            })()}
          </nav>

          {collapsed ? (
            <div className="sidebar-footer p-2 border-t border-border/60 flex flex-col items-center gap-2">
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="size-8 rounded-full bg-clay-200 grid place-items-center text-xs font-medium" aria-label={profile?.full_name ?? "Account"}>
                    {(profile?.full_name ?? profile?.email ?? "?").slice(0, 1).toUpperCase()}
                  </div>
                </TooltipTrigger>
                <TooltipContent side="right">{profile?.full_name ?? profile?.email ?? "Account"}</TooltipContent>
              </Tooltip>
              {profile?.role === "employee" && <PhotoCameraIndicator />}
              {canPractice && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={startPractice}
                      disabled={switchingPractice}
                      aria-label="Switch to Practice Mode"
                      className="size-8 grid place-items-center rounded-lg bg-practice/15 text-foreground hover:bg-practice/30 transition-colors disabled:opacity-60"
                    >
                      <FlaskConical className="size-4" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right">Switch to Practice Mode</TooltipContent>
                </Tooltip>
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={signOut}
                    aria-label={inPractice ? "Exit Practice Mode" : t("Sign out")}
                    className="size-8 grid place-items-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-clay-200/50 transition-colors"
                  >
                    <LogOut className="size-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right">{inPractice ? "Exit Practice Mode" : t("Sign out")}</TooltipContent>
              </Tooltip>
            </div>
          ) : (
          <div className="p-4 border-t border-border/60">
            <div className="bg-clay-200/50 rounded-lg p-3 ring-1 ring-black/5">
              <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-2">
                {!profile ? "\u00a0" : profile.isSuperAdmin ? "Super admin" : profile.role === "owner" ? "Owner" : profile.role === "manager" ? "Manager" : "Cleaner"}
              </p>
              <div className="flex items-center gap-3 mb-3">
                <div className="size-8 rounded-full bg-clay-200 grid place-items-center text-xs font-medium">
                  {profile ? (profile.full_name ?? profile.email ?? "?").slice(0, 1).toUpperCase() : ""}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{profile ? profile.full_name ?? "—" : "\u00a0"}</p>
                  <p className="text-xs text-muted-foreground truncate">{profile?.email}</p>
                </div>
              </div>
              {canPractice && (
                <button
                  type="button"
                  onClick={startPractice}
                  disabled={switchingPractice}
                  className="mb-3 w-full flex items-center justify-center gap-2 rounded-md bg-practice/15 px-2 py-2 text-xs font-semibold text-foreground ring-1 ring-practice/40 hover:bg-practice/30 transition-colors disabled:opacity-60"
                >
                  <FlaskConical className="size-3.5" /> {switchingPractice ? "Opening Practice Mode…" : "Switch to Practice Mode"}
                </button>
              )}
              {profile?.role === "employee" && <PhotoCameraIndicator />}
              <button
                onClick={signOut}
                className="w-full flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                <LogOut className="size-3" /> {inPractice ? "Exit Practice Mode" : t("Sign out")}
              </button>
            </div>
          </div>
          )}
        </aside>
        </TooltipProvider>

        {/* mobile top bar */}
        <div className="md:hidden fixed top-(--practice-offset) inset-x-0 z-20 bg-clay-100 border-b border-border/60 px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <img src={wrrcLogo.url} alt="Wash Rinse Repeat Cleaning Services" className="h-8 w-auto object-contain" />
          </div>

          <div className="flex items-center gap-3">
            {profile?.role === "employee" && <PhotoCameraIndicator />}
            {canPractice && (
              <button
                type="button"
                onClick={startPractice}
                disabled={switchingPractice}
                aria-label="Switch to Practice Mode"
                className="inline-flex items-center gap-1 rounded-md bg-practice/15 px-2 py-1 text-xs font-semibold text-foreground ring-1 ring-practice/40 disabled:opacity-60"
              >
                <FlaskConical className="size-3.5" /> {switchingPractice ? "Opening…" : "Practice"}
              </button>
            )}
            <button onClick={signOut} aria-label={inPractice ? "Exit Practice Mode" : t("Sign out")} className="text-xs text-muted-foreground"><LogOut className="size-4" /></button>
          </div>
        </div>
        {/* mobile bottom nav */}
        <div className="md:hidden fixed bottom-0 inset-x-0 z-20 bg-clay-100 border-t border-border/60 flex overflow-x-auto pb-[env(safe-area-inset-bottom)]">
          {primaryNav.map((item) => {
            const active = pathname.startsWith(item.to);
            const Icon = item.icon;
            return (
              <Link key={item.to} to={item.to} className={`relative flex-1 min-w-[68px] shrink-0 flex flex-col items-center py-2 px-1 text-[10px] whitespace-nowrap ${active ? "text-brand" : "text-muted-foreground"}`}>
                <Icon className="size-4 mb-0.5" />
                {t(item.label)}
                {item.to === "/messages" && unreadCount > 0 && (
                  <span className="absolute top-1 right-1/3 bg-brand text-brand-foreground text-[9px] font-medium rounded-full size-3.5 grid place-items-center">
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </span>
                )}
              </Link>
            );
          })}
        </div>

        <main className="flex-1 flex flex-col pt-14 md:pt-0 pb-16 md:pb-0 min-w-0">
          {children}
        </main>
      </div>
      <AiChat />
      </div>
    </>
  );
}

export function PageHeader({ title, subtitle, subtitleClassName, action, back, dense, stacked }: { title: string; subtitle?: string; subtitleClassName?: string; action?: ReactNode; back?: () => void; dense?: boolean; stacked?: boolean }) {
  // Dense: full-width single toolbar row for data-heavy screens (Schedule) so the content gets the height.
  if (dense) return (
    <header className="bg-clay-50 border-b border-border/60 sticky top-0 z-10 backdrop-blur">
      <div className="px-3 md:px-4 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="min-w-0 flex items-baseline gap-x-3 flex-wrap">
          <h1 className="text-xl font-medium tracking-tight">{title}</h1>
          {subtitle && <p className={`text-sm ${subtitleClassName ?? "text-muted-foreground"}`}>{subtitle}</p>}
        </div>
        {action}
      </div>
    </header>
  );
  return (
    <header className={`bg-clay-50 border-b border-border/60 ${stacked ? "relative" : "sticky top-0"} z-10 backdrop-blur`}>
      {back && (
        <div className="max-w-6xl mx-auto px-4 md:px-6 pt-3">
          <button
            type="button"
            onClick={back}
            aria-label="Back"
            className="inline-flex items-center gap-1.5 rounded-lg border border-input bg-background/70 px-2.5 py-1.5 text-sm font-medium hover:bg-clay-100"
          >
            <ArrowLeft className="size-4" /> Back
          </button>
        </div>
      )}
      <div className={`max-w-6xl mx-auto px-6 md:px-8 flex flex-col ${stacked ? "items-stretch" : "sm:flex-row sm:items-center sm:justify-between"} gap-3 sm:gap-4 ${back ? "pt-1 pb-6" : "py-6"}`}>
        <div className="min-w-0">
          <h1 className="text-2xl font-medium tracking-tight text-balance">{title}</h1>
          {subtitle && <p className={`text-sm mt-1 ${subtitleClassName ?? "text-muted-foreground"}`}>{subtitle}</p>}
        </div>
        {action}
      </div>
    </header>
  );
}

export function BrandButton({ children, onClick, type = "button" }: { children: ReactNode; onClick?: () => void; type?: "button" | "submit" }) {
  return (
    <button
      type={type}
      onClick={onClick}
      className="inline-flex items-center gap-2 bg-brand text-brand-foreground text-sm font-medium rounded-lg px-3 py-2 hover:opacity-90 transition-opacity"
    >
      <Plus className="size-4" />
      {children}
    </button>
  );
}
