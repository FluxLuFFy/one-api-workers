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
  SlidersHorizontal,
  Rocket,
  Zap,
  Search,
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
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";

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
  { titleKey: "sidebar.quickStart", href: "/quick-start", icon: Rocket, group: "tools" },
  { titleKey: "sidebar.settings", href: "/settings", icon: SlidersHorizontal, group: "system" },
];

const groupOrder: NavGroup[] = ["overview", "management", "tools", "system"];
const groupLabels: Record<NavGroup, string> = { overview: "Overview", management: "Gateway", tools: "Gateway", system: "System" };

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
    "flex h-9 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-muted/80 data-[state=open]:text-foreground",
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
        className={cn(
          "group relative flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150 lg:min-h-10",
          collapsed && "justify-center px-0 w-10 h-10 mx-auto",
          isActive
            ? "bg-primary-tint text-primary-hover dark:text-foreground [&_svg]:text-primary"
            : "text-muted-foreground hover:text-foreground hover:bg-muted/80",
        )}
      >
        <item.icon
          className={cn(
            "h-[17px] w-[17px] flex-shrink-0",
            !isActive && "group-hover:scale-105 transition-transform duration-150",
          )}
        />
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
        "bg-card border-r flex flex-col h-full transition-all duration-300 ease-out",
        collapsed ? "w-[72px]" : "w-[260px]",
        className,
      )}
    >
      {/* Header */}
      <div
        className={cn("h-14 flex items-center border-b px-2", collapsed ? "justify-center px-0" : "justify-between")}
      >
        {collapsed ? (
          <div className="w-9 h-9 rounded-lg bg-primary flex items-center justify-center">
            <Zap className="h-4 w-4 text-white" />
          </div>
        ) : (
          <>
            <div className="w-full flex items-center justify-center gap-2.5">
              <span className="font-semibold text-[14px] tracking-tight leading-tight">One API on Workers</span>
            </div>
            {onClose && (
              <button
                type="button"
                className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors lg:hidden"
                onClick={onClose}
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </>
        )}
      </div>

      {!collapsed && (
        <div className="px-2.5 pt-3">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }))}
            className="flex h-9 w-full items-center gap-2 rounded-md border bg-muted/40 px-3 text-[13px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="flex-1 text-left">Search…</span>
            <kbd className="rounded border bg-card px-1.5 py-0.5 font-mono text-[10px]">Ctrl K</kbd>
          </button>
        </div>
      )}

      {/* Navigation */}
      <ScrollArea className="flex-1">
        <nav className="px-2.5 py-3">
          {groupOrder.map((group) => (
            <div key={group} className="space-y-1">
              {group === "system" && <Separator className="my-3 bg-border/60" />}
              {!collapsed && group !== "tools" && (
                <p className="px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wider text-text-3">{groupLabels[group]}</p>
              )}
              {groupedNavItems[group].map((item) => (
                <NavLink key={item.href} item={item} />
              ))}
            </div>
          ))}
        </nav>
      </ScrollArea>

      {/* Footer */}
      <div className={cn("p-2.5 border-t", collapsed && "p-2")}>
        {/* Action Buttons */}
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

        {!collapsed && (
          <div className="mb-2 flex items-center gap-2.5 rounded-md px-2 py-1.5">
            <Avatar className="h-8 w-8"><AvatarFallback>AD</AvatarFallback></Avatar>
            <div className="min-w-0 leading-tight">
              <div className="truncate text-[13px] font-medium">Admin</div>
              <div className="truncate text-xs text-muted-foreground">Gateway console · v0.0.1</div>
            </div>
          </div>
        )}
        {/* Logout Button */}
        <button
          type="button"
          title={collapsed ? t("sidebar.logout") : undefined}
          className={cn(
            "flex items-center justify-center gap-2 w-full rounded-md text-[13px] font-medium transition-all duration-150",
            collapsed ? "h-9" : "h-9 px-3",
            "bg-destructive/8 text-destructive hover:bg-destructive/15",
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
