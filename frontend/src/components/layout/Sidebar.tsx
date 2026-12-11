import { Link, useLocation, useNavigate } from "react-router-dom";
import { cn } from "@/lib/utils";
import {
  Link as LinkIcon,
  Key,
  DollarSign,
  BarChart3,
  FileText,
  TestTube2,
  GitBranch,
  Languages,
  Check,
  LogOut,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  Route,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { useAuthStore } from "@/store/auth";
import { useTranslation } from "react-i18next";
import { changeLanguage, SUPPORTED_LANGUAGES, type SupportedLanguage } from "@/i18n";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ThemeToggle } from "@/components/ThemeToggle";

type NavGroup = "overview" | "management" | "tools" | "system";

interface NavItem {
  titleKey: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  group: NavGroup;
}

const navItemDefs: NavItem[] = [
  { titleKey: "sidebar.dashboard", href: "/dashboard", icon: BarChart3, group: "overview" },
  { titleKey: "sidebar.channels", href: "/channels", icon: LinkIcon, group: "management" },
  { titleKey: "sidebar.tokens", href: "/tokens", icon: Key, group: "management" },
  { titleKey: "sidebar.pricing", href: "/pricing", icon: DollarSign, group: "management" },
  { titleKey: "sidebar.usageLogs", href: "/usage-logs", icon: FileText, group: "tools" },
  { titleKey: "sidebar.apiTest", href: "/api-test", icon: TestTube2, group: "tools" },
  { titleKey: "sidebar.settings", href: "/settings", icon: SlidersHorizontal, group: "system" },
];

const groupOrder: NavGroup[] = ["overview", "management", "tools", "system"];

interface SidebarProps {
  className?: string;
  onNavigate?: () => void;
  onClose?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  showCollapseToggle?: boolean;
}

export function Sidebar({
  className,
  onNavigate,
  onClose,
  collapsed = false,
  onToggleCollapse,
  showCollapseToggle = false,
}: SidebarProps) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { logout } = useAuthStore();
  const langLabels: Record<SupportedLanguage, string> = {
    "zh-CN": t("language.zhCN"),
    "zh-TW": t("language.zhTW"),
    en: t("language.en"),
  };

  const currentLanguage = SUPPORTED_LANGUAGES.includes(i18n.language as SupportedLanguage)
    ? (i18n.language as SupportedLanguage)
    : "zh-CN";
  const currentLangLabel = langLabels[currentLanguage];
  const actionButtonClassName = cn(
    "flex h-9 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-sidebar-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-sidebar-muted data-[state=open]:text-foreground",
    collapsed ? "w-10" : "w-full",
  );

  const handleLogout = async () => {
    await logout();
    navigate("/", { replace: true });
    onNavigate?.();
  };

  const NavLink = ({ item }: { item: NavItem }) => {
    const isActive = location.pathname === item.href || location.pathname.startsWith(`${item.href}/`);
    const title = t(item.titleKey);
    return (
      <Link
        to={item.href}
        onClick={() => onNavigate?.()}
        title={collapsed ? title : undefined}
        aria-current={isActive ? "page" : undefined}
        className={cn(
          "group flex items-center gap-3 rounded-md px-3 py-2 text-[13px] font-medium transition-colors duration-150",
          collapsed && "mx-auto h-10 w-10 justify-center px-0",
          isActive
            ? "bg-sidebar-muted text-foreground [&_svg]:text-primary"
            : "text-muted-foreground hover:bg-sidebar-muted hover:text-foreground",
        )}
      >
        <item.icon className="h-4 w-4 flex-shrink-0" />
        {!collapsed && <span>{title}</span>}
      </Link>
    );
  };

  const groupedNavItems = (() => {
    const groups: Record<NavGroup, NavItem[]> = {
      overview: [],
      management: [],
      tools: [],
      system: [],
    };
    navItemDefs.forEach((item) => {
      groups[item.group].push(item);
    });
    return groups;
  })();

  return (
    <aside
      className={cn(
        "flex h-full flex-col border-r border-border bg-sidebar text-sidebar-foreground transition-all duration-300 ease-out",
        collapsed ? "w-[68px]" : "w-60",
        className,
      )}
    >
      <div
        className={cn(
          "flex h-14 items-center border-b border-border px-3",
          collapsed ? "justify-center px-0" : "justify-between",
        )}
      >
        {collapsed ? (
          <span className="flex h-9 w-9 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Route className="h-4 w-4" />
          </span>
        ) : (
          <>
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
                <Route className="h-3.5 w-3.5" />
              </span>
              <span className="truncate text-[14px] font-semibold tracking-tight">{t("app.name")}</span>
            </div>
            {onClose && (
              <button
                type="button"
                aria-label={t("sidebar.close")}
                className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-sidebar-muted hover:text-foreground lg:hidden"
                onClick={onClose}
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </>
        )}
      </div>

      {!collapsed && (
        <div className="px-3 pt-3">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }))}
            className="flex h-9 w-full items-center gap-2 rounded-md border border-border bg-card px-3 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="flex-1 text-left">{t("sidebar.searchPlaceholder")}</span>
            <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              {t("sidebar.shortcut")}
            </kbd>
          </button>
        </div>
      )}

      <nav className="scrollbar-thin flex-1 overflow-y-auto px-3 py-3">
        {groupOrder.map((group) => (
          <div
            key={group}
            className={cn("space-y-0.5", group !== groupOrder[0] && "mt-3 border-t border-border pt-3")}
          >
            {groupedNavItems[group].map((item) => (
              <NavLink key={item.href} item={item} />
            ))}
          </div>
        ))}
      </nav>

      <div className={cn("border-t border-border p-3", collapsed && "p-2")}>
        <TooltipProvider delayDuration={120}>
          <div
            className={cn(
              "mb-2 grid gap-1.5",
              collapsed ? "grid-cols-1 justify-items-center" : showCollapseToggle ? "grid-cols-4" : "grid-cols-3",
            )}
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <a
                  href="https://github.com/Tokinx/one-api-workers"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="GitHub"
                  className={actionButtonClassName}
                >
                  <GitBranch className="h-3.5 w-3.5" />
                </a>
              </TooltipTrigger>
              <TooltipContent side="top">GitHub</TooltipContent>
            </Tooltip>

            <ThemeToggle compact className={actionButtonClassName} />

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`${t("sidebar.language")} · ${currentLangLabel}`}
                  className={actionButtonClassName}
                >
                  <Languages className="h-3.5 w-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="center" className="w-40">
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <DropdownMenuItem key={lang} className="justify-between" onSelect={() => changeLanguage(lang)}>
                    <span>{langLabels[lang]}</span>
                    {currentLanguage === lang && <Check className="h-3.5 w-3.5 text-primary" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {showCollapseToggle && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={onToggleCollapse}
                    aria-label={collapsed ? t("sidebar.openSidebar") : t("sidebar.collapse")}
                    className={actionButtonClassName}
                  >
                    {collapsed ? <PanelLeftOpen className="h-3.5 w-3.5" /> : <PanelLeftClose className="h-3.5 w-3.5" />}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">
                  {collapsed ? t("sidebar.openSidebar") : t("sidebar.collapse")}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        </TooltipProvider>

        <button
          type="button"
          title={collapsed ? t("sidebar.logout") : undefined}
          className={cn(
            "flex h-9 w-full items-center justify-center gap-2 rounded-md bg-destructive/10 text-[13px] font-medium text-destructive transition-colors hover:bg-destructive/20",
            !collapsed && "px-3",
          )}
          onClick={handleLogout}
        >
          <LogOut className="h-3.5 w-3.5" />
          {!collapsed && <span>{t("sidebar.logout")}</span>}
        </button>
      </div>
    </aside>
  );
}
