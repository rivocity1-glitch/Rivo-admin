import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Bike,
  Crown,
  CreditCard,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  RotateCcw,
  Search,
  Settings as SettingsIcon,
  ShoppingBag,
  Store,
  Users,
  UserPlus,
} from "lucide-react";
import { Dashboard } from "./components/pages/Dashboard";
import { Vendors } from "./components/pages/Vendors";
import { Riders } from "./components/pages/Riders";
import { Pickers } from "./components/pages/Pickers";
import { Login } from "./components/pages/Login";
import { Customers } from "./components/pages/Customers";
import { Orders } from "./components/pages/Orders";
import { Settlements } from "./components/pages/Settlements";
import { Refunds } from "./components/pages/Refunds";
import { Supports } from "./components/pages/Support";
import { Feedback } from "./components/pages/Feedback";
import { SOS } from "./components/pages/sos";
import { Subscriptions } from "./components/pages/Subscriptions";
import { Notifications } from "./components/pages/Notifications";
import { Analytics } from "./components/pages/Analytics";
import { Settings } from "./components/pages/Settings";
import { supabase } from "../lib/supabase";
import { canViewAdminModule, getAdminAccess } from "../lib/adminAccess";
import RequestsCenter from "./components/pages/RequestsCenter";
import SmartCatalogueImport from "./components/pages/SmartCatalogueImport";
// Product matching and vendor catalogue request workflows are routed inside SmartCatalogueImport.

import { NotificationService } from "../services/notificationService";
import { BrowserNotification } from "../services/browserNotification";

export default function App() {
  const [session, setSession] = useState<any>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const [currentTab, setCurrentTab] = useState("dashboard");
  const [supportBadge, setSupportBadge] = useState<{
    count: number;
    bgClass: string;
  } | null>(null);

  const [unreadNotificationCount, setUnreadNotificationCount] =
    useState<number>(0);

  // Fixed Sidebar Badges State (Notifications completely removed)
  const [sidebarCounts, setSidebarCounts] = useState({
    requests: 0,
    settlements: 0,
    refunds: 0,
  });

  // Realtime notification initialization and listener engine
  useEffect(() => {
    if (!session) return;

    let unsubscribe: (() => void) | undefined;
    let cancelled = false;

    async function initNotifications() {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (!user || cancelled) return;

        const initialUnread =
          await NotificationService.getUnreadCount(user.id);

        if (cancelled) return;
        const initialCount = initialUnread.count ?? initialUnread.data?.length ?? 0;
        setUnreadNotificationCount(initialCount);

        if (cancelled) return;
        const stop = NotificationService.subscribe(
          user.id,
          async (notification: any) => {
            if (cancelled) return;
            const updatedUnread =
              await NotificationService.getUnreadCount(user.id);

            if (cancelled) return;
            const updatedCount = updatedUnread.count ?? updatedUnread.data?.length ?? 0;
            setUnreadNotificationCount(updatedCount);

            if (notification?.title && notification?.message) {
              BrowserNotification.show(notification.title, {
                body: notification.message,
              });
            } else {
              BrowserNotification.show("New Notification", {
                body: "You have a new notification.",
              });
            }
          }
        );
        if (cancelled) stop();
        else unsubscribe = stop;
      } catch (err) {
        if (!cancelled) {
          console.error("Failed to initialize notification system:", err);
        }
      }
    }

    void initNotifications();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [session]);

  async function syncSupportBadgeCount() {
    try {
      const [customer, vendor, rider] = await Promise.all([
        supabase
          .from("customer_support_tickets")
          .select("id", { count: "exact", head: true })
          .in("status", ["open", "in_progress"]),
        supabase
          .from("vendor_support_tickets")
          .select("id", { count: "exact", head: true })
          .in("status", ["open", "in_progress"]),
        supabase
          .from("rider_support_tickets")
          .select("id", { count: "exact", head: true })
          .in("status", ["open", "in_progress"]),
      ]);

      if (customer.error) throw customer.error;
      if (vendor.error) throw vendor.error;
      if (rider.error) throw rider.error;

      const count =
        (customer.count || 0) +
        (vendor.count || 0) +
        (rider.count || 0);

      setSupportBadge(
        count > 0
          ? {
              count,
              bgClass: "bg-[#22C55E] text-white",
            }
          : null
      );
    } catch (err) {
      console.error(
        "Support badge calculation synchronizer failed:",
        err
      );
    }
  }

  // Updated Counter Sync Engine
  async function syncSidebarCounts() {
    try {
      // 1. Request Center Count
      const {
        count: requestsCount,
        error: errReq,
      } = await supabase
        .from("subscription_payment_requests")
        .select("*", { count: "exact", head: true })
        .eq("status", "pending");

      if (errReq) throw errReq;

      // 2. Settlements Count
      const {
        count: settlementsCount,
        error: errSet,
      } = await supabase
        .from("vendor_settlements")
        .select("*", { count: "exact", head: true })
        .eq("status", "pending");

      if (errSet) throw errSet;

      // 3. Refunds Count
      const {
        count: refundsCount,
        error: errRef,
      } = await supabase
        .from("refunds")
        .select("*", { count: "exact", head: true })
        .eq("status", "pending");
      if (errRef) throw errRef;

      setSidebarCounts({
        requests: requestsCount || 0,
        settlements: settlementsCount || 0,
        refunds: refundsCount || 0,
      });
    } catch (err) {
      console.error(
        "Failed to sync sidebar counts:",
        err
      );
    }
  }

  useEffect(() => {
    let mounted = true;

    async function restoreAdminSession() {
      try {
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (authError) throw authError;
        if (!user) {
          localStorage.removeItem("rivo_admin_session");
          if (mounted) setSession(null);
          return;
        }

        const adminData = await getAdminAccess(user.id);

        localStorage.setItem("rivo_admin_session", JSON.stringify(adminData));
        if (mounted) setSession(adminData);
      } catch (error) {
        console.error("Admin session validation failed:", error);
        localStorage.removeItem("rivo_admin_session");
        if (mounted) setSession(null);
      } finally {
        if (mounted) setIsInitializing(false);
      }
    }

    restoreAdminSession();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, authSession) => {
      if (!authSession) {
        localStorage.removeItem("rivo_admin_session");
        if (mounted) setSession(null);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (session) {
      syncSupportBadgeCount();

      const interval = setInterval(
        syncSupportBadgeCount,
        10000
      );

      return () => clearInterval(interval);
    }
  }, [session]);

  // 30-Second Refresh Cycle for operational approvals
  useEffect(() => {
    if (session) {
      syncSidebarCounts();

      const interval = setInterval(
        syncSidebarCounts,
        30000
      );

      return () => clearInterval(interval);
    }
  }, [session]);

  async function handleLogout() {
    const confirmation = window.confirm("Are you sure you want to sign out?");
    if (!confirmation) return;

    try {
      await supabase.auth.signOut();
    } catch (error) {
      console.error("Supabase sign-out failed:", error);
    } finally {
      localStorage.removeItem("rivo_admin_session");
      setSession(null);
    }
  }

  useEffect(() => {
    if (!session || session.role === "super_admin") return;

    // Sub Admins must land on a module they were explicitly granted.
    // Dashboard is not a default fallback and is hidden unless "view" was granted.
    const permittedModules = [
      "dashboard", "vendors", "riders", "pickers", "customers", "orders",
      "settlements", "refunds", "support", "feedback", "sos", "requests",
      "subscriptions", "notifications", "analytics", "product-import",
    ];
    const firstPermittedModule = permittedModules.find((module) =>
      canViewAdminModule(session, module)
    );

    const currentTabAllowed =
      currentTab !== "settings" && canViewAdminModule(session, currentTab);

    if (!currentTabAllowed) {
      setCurrentTab(firstPermittedModule || "no-access");
    }
  }, [currentTab, session]);

  if (isInitializing) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC]">
        <div className="w-8 h-8 border-4 border-[#22C55E] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!session) {
    return <Login />;
  }

  const navItems = [
    {
      id: "dashboard",
      label: "Dashboard",
      icon: <LayoutDashboard className="w-4 h-4" />,
    },
    {
      id: "vendors",
      label: "Vendors",
      icon: <Store className="w-4 h-4" />,
    },
    {
      id: "riders",
      label: "Riders",
      icon: <Bike className="w-4 h-4" />,
    },
    {
      id: "pickers",
      label: "Pickers",
      icon: <UserPlus className="w-4 h-4" />,
    },
    {
      id: "customers",
      label: "Customers",
      icon: <Users className="w-4 h-4" />,
    },
    {
      id: "orders",
      label: "Orders",
      icon: <ShoppingBag className="w-4 h-4" />,
    },
    {
      id: "settlements",
      label: "Settlements",
      icon: <CreditCard className="w-4 h-4" />,
    },
    {
      id: "refunds",
      label: "Refunds",
      icon: <RotateCcw className="w-4 h-4" />,
    },
    {
      id: "support",
      label: "Support",
      icon: <HelpCircle className="w-4 h-4" />,
    },
    {
      id: "feedback",
      label: "Feedback",
      icon: <MessageSquare className="w-4 h-4" />,
    },
    {
      id: "sos",
      label: "Emergency SOS",
      icon: <AlertTriangle className="w-4 h-4" />,
    },
    {
      id: "requests",
      label: "Request Center",
      icon: <Bell className="w-4 h-4" />,
    },
    {
      id: "subscriptions",
      label: "Subscriptions",
      icon: <Crown className="w-4 h-4" />,
    },
    {
      id: "notifications",
      label: "Notifications",
      icon: <Bell className="w-4 h-4" />,
    },
    {
      id: "analytics",
      label: "Analytics",
      icon: <BarChart3 className="w-4 h-4" />,
    },
    {
      id: "product-import",
      label: "Master Product Import",
      icon: <ShoppingBag className="w-4 h-4" />,
    },
    {
      id: "settings",
      label: "Settings",
      icon: <SettingsIcon className="w-4 h-4" />,
    },
  ].filter((item) => item.id === "settings" ? session.role === "super_admin" : canViewAdminModule(session, item.id));



  return (
    <div className="flex bg-[#F8FAFC] min-h-screen w-full font-sans antialiased text-[#0F172A]">
      {/* 1. SIDEBAR DESIGN */}
      <aside className="w-64 bg-white border-r border-[#E2E8F0] flex flex-col justify-between fixed h-full z-30">
        <div className="overflow-y-auto flex-1">
          <div className="h-16 flex items-center px-6 border-b border-[#F1F5F9] gap-3">
            <div className="w-7 h-7 rounded-lg bg-[#22C55E] flex items-center justify-center text-white font-bold text-sm shadow-sm shadow-[#22C55E]/20">
              R
            </div>

            <div>
              <span className="font-bold text-sm text-[#0F172A] block leading-none">
                Rivo
              </span>

              <span className="text-[10px] text-[#64748B] font-medium mt-0.5 block">
                Admin
              </span>
            </div>
          </div>

          <nav className="p-3 space-y-0.5">
            {navItems.map((item) => {
              const isActive =
                currentTab === item.id;

              const isSupportItem =
                item.id === "support";

              return (
                <button
                  key={item.id}
                  onClick={() =>
                    setCurrentTab(item.id)
                  }
                  className={`w-full h-9 px-3 rounded-lg text-xs font-semibold flex items-center justify-between group ${
                    isActive
                      ? "bg-[#F0FDF4] text-[#16A34A]"
                      : "text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC]"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`transition-colors duration-200 ${
                        isActive
                          ? "text-[#22C55E]"
                          : "text-[#94A3B8] group-hover:text-[#64748B]"
                      }`}
                    >
                      {item.icon}
                    </span>

                    <span>{item.label}</span>
                  </div>

                  {isSupportItem &&
                    supportBadge && (
                      <span
                        className={`h-4 min-w-[16px] px-1 rounded-full text-[9px] font-bold flex items-center justify-center shadow-sm ${supportBadge.bgClass}`}
                      >
                        {supportBadge.count}
                      </span>
                    )}

                  {(() => {
                    const badgeConfigs: Record<
                      string,
                      {
                        count: number;
                        classes: string;
                      }
                    > = {
                      requests: {
                        count:
                          sidebarCounts.requests,
                        classes:
                          "bg-red-500 text-white animate-pulse",
                      },
                      settlements: {
                        count:
                          sidebarCounts.settlements,
                        classes:
                          "bg-orange-500 text-white animate-pulse",
                      },
                      refunds: {
                        count:
                          sidebarCounts.refunds,
                        classes:
                          "bg-red-500 text-white animate-pulse",
                      },
                    };

                    const targetConfig =
                      badgeConfigs[item.id];

                    if (
                      targetConfig &&
                      targetConfig.count > 0
                    ) {
                      return (
                        <span
                          className={`h-4 min-w-[16px] px-1 rounded-full text-[9px] font-bold flex items-center justify-center shadow-sm ${targetConfig.classes}`}
                        >
                          {targetConfig.count}
                        </span>
                      );
                    }

                    return null;
                  })()}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-3 border-t border-[#F1F5F9] bg-white space-y-2">
          <div className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#F1F5F9]">
            <div className="w-8 h-8 rounded-full bg-[#E8FBF0] border border-[#DCFCE7] flex items-center justify-center text-xs font-bold text-[#16A34A]">
              {session.name
                ? session.name[0]
                : "A"}
            </div>

            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-[#0F172A] truncate leading-tight">
                {session.name || "Admin User"}
              </p>

              <p className="text-[10px] text-[#94A3B8] truncate font-medium capitalize mt-0.5">
                {session.role?.replace("_", " ")}
              </p>
            </div>
          </div>

          <button
            onClick={handleLogout}
            className="w-full h-9 px-3 text-xs font-semibold text-[#64748B] hover:text-red-600 hover:bg-red-50 rounded-lg flex items-center gap-2.5 group"
          >
            <LogOut className="w-4 h-4 text-[#94A3B8] group-hover:text-red-500" />
            <span>Sign Out Session</span>
          </button>
        </div>
      </aside>

      {/* 2. MAIN LAYOUT FLEX LAYER CONTAINER */}
      <div className="flex-1 flex flex-col pl-64 min-w-0">
        <header className="h-16 bg-white border-b border-[#E2E8F0] flex items-center justify-between px-8 sticky top-0 z-20">
          <div className="flex items-center gap-2 text-xs font-medium">
            <span className="text-[#94A3B8]">
              Rivo
            </span>

            <span className="text-[#E2E8F0]">
              /
            </span>

            <span className="text-[#475569] capitalize font-semibold">
              {currentTab}
            </span>
          </div>

          <div className="flex items-center gap-4">
            <button
              onClick={() =>
                setCurrentTab("notifications")
              }
              className="relative p-2 text-[#64748B] hover:text-[#0F172A] focus:outline-none"
              aria-label="Notifications"
            >
              <Bell className="w-5 h-5" />

              {unreadNotificationCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 bg-red-500 text-white text-[10px] font-bold h-4 min-w-[16px] px-1 rounded-full flex items-center justify-center leading-none border-2 border-white shadow-sm">
                  {unreadNotificationCount >
                  99
                    ? "99+"
                    : unreadNotificationCount}
                </span>
              )}
            </button>

            <div className="text-right text-xs text-[#64748B] font-medium bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-1.5 rounded-lg">
              {new Date().toLocaleDateString(
                "en-US",
                {
                  weekday: "short",                  day: "numeric",
                  month: "short",
                  year: "numeric",
                }
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-8 overflow-y-auto">
          {currentTab === "no-access" && (
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-10 text-center">
              <h2 className="text-lg font-bold text-[#0F172A]">No modules assigned</h2>
              <p className="mt-2 text-sm text-[#64748B]">Your Sub Admin account does not currently have access to any Admin Panel modules. Contact your Super Admin to request access.</p>
            </div>
          )}
          {currentTab === "dashboard" && canViewAdminModule(session, "dashboard") && (
            <Dashboard />
          )}

          {currentTab === "vendors" && (
            <Vendors />
          )}

          {currentTab === "riders" && (
            <Riders />
          )}

          {currentTab === "pickers" && (
            <Pickers />
          )}

          {currentTab === "customers" && (
            <Customers />
          )}

          {currentTab === "orders" && (
            <Orders />
          )}

          {currentTab === "settlements" && (
            <Settlements />
          )}

          {currentTab === "refunds" && (
            <Refunds />
          )}

          {currentTab === "support" && (
            <Supports />
          )}

          {currentTab === "feedback" && (
            <Feedback />
          )}

          {currentTab === "sos" && (
            <SOS />
          )}

          {currentTab === "requests" && (
            <RequestsCenter />
          )}

          {currentTab === "subscriptions" && (
            <Subscriptions />
          )}

          {currentTab === "notifications" && (
            <Notifications />
          )}

          {currentTab === "analytics" && (
            <Analytics />
          )}

          {currentTab === "settings" && (
            <Settings />
          )}

          {currentTab === "product-import" && <SmartCatalogueImport />}




          {currentTab !== "dashboard" &&
            currentTab !== "vendors" &&
            currentTab !== "riders" &&
            currentTab !== "pickers" &&
            currentTab !== "customers" &&
            currentTab !== "orders" &&
            currentTab !== "settlements" &&
            currentTab !== "refunds" &&
            currentTab !== "support" &&
            currentTab !== "feedback" &&
            currentTab !== "sos" &&
            currentTab !== "requests" &&
            currentTab !== "subscriptions" &&
            currentTab !== "notifications" &&
            currentTab !== "analytics" &&
            currentTab !== "settings" &&
            currentTab !== "product-import" &&
            (
              <div className="bg-white border border-[#E2E8F0] rounded-xl p-16 text-center text-xs font-medium text-[#94A3B8]">
                The{" "}
                <span className="capitalize text-[#475569] font-semibold">
                  "{currentTab}"
                </span>{" "}
                panel is connected and preparing for production initialization.
              </div>
            )}
        </main>
      </div>
    </div>
  );
}
