import { useCallback, useMemo } from 'react';
import {
    Baby, Bike, BookOpen, Brain, Briefcase, Building2, CalendarDays, Camera, Car, ClipboardList, Code2, Coffee,
    Dog, Dumbbell, FileText, Film, Flag, Flame, Folder, Gamepad2, Gift, Globe2, GraduationCap, Hammer, Handshake,
    Heart, Home, Landmark, Laptop, Leaf, Lightbulb, LineChart, Mail, MapPin, Megaphone, Mountain, Music, Package,
    Palette, PenTool, PiggyBank, Plane, Puzzle, Receipt, Rocket, ShieldCheck, ShoppingCart, Sparkles, Sprout, Star,
    Stethoscope, Sun, Target, Tent, Trophy, Users, Utensils, Wallet, Wrench, Zap,
    type LucideIcon,
} from 'lucide-react';
import { useTaskStore, type AppearanceSettings } from '@mindwtr/core';
import { cn } from '../../../lib/utils';

export const DEFAULT_PROJECT_ICON = 'folder';

/**
 * Curated Lucide icons for projects, grouped loosely by GTD life areas
 * (work, home, health, money, learning, leisure). Order is the picker order.
 */
export const PROJECT_ICON_OPTIONS: ReadonlyArray<{ name: string; icon: LucideIcon }> = [
    { name: 'folder', icon: Folder },
    { name: 'briefcase', icon: Briefcase },
    { name: 'target', icon: Target },
    { name: 'rocket', icon: Rocket },
    { name: 'flag', icon: Flag },
    { name: 'star', icon: Star },
    { name: 'lightbulb', icon: Lightbulb },
    { name: 'sparkles', icon: Sparkles },
    { name: 'clipboard-list', icon: ClipboardList },
    { name: 'file-text', icon: FileText },
    { name: 'calendar-days', icon: CalendarDays },
    { name: 'mail', icon: Mail },
    { name: 'megaphone', icon: Megaphone },
    { name: 'handshake', icon: Handshake },
    { name: 'users', icon: Users },
    { name: 'building-2', icon: Building2 },
    { name: 'laptop', icon: Laptop },
    { name: 'code-2', icon: Code2 },
    { name: 'line-chart', icon: LineChart },
    { name: 'shield-check', icon: ShieldCheck },
    { name: 'home', icon: Home },
    { name: 'hammer', icon: Hammer },
    { name: 'wrench', icon: Wrench },
    { name: 'package', icon: Package },
    { name: 'shopping-cart', icon: ShoppingCart },
    { name: 'utensils', icon: Utensils },
    { name: 'coffee', icon: Coffee },
    { name: 'baby', icon: Baby },
    { name: 'dog', icon: Dog },
    { name: 'gift', icon: Gift },
    { name: 'heart', icon: Heart },
    { name: 'stethoscope', icon: Stethoscope },
    { name: 'dumbbell', icon: Dumbbell },
    { name: 'bike', icon: Bike },
    { name: 'brain', icon: Brain },
    { name: 'sun', icon: Sun },
    { name: 'leaf', icon: Leaf },
    { name: 'sprout', icon: Sprout },
    { name: 'wallet', icon: Wallet },
    { name: 'piggy-bank', icon: PiggyBank },
    { name: 'receipt', icon: Receipt },
    { name: 'landmark', icon: Landmark },
    { name: 'graduation-cap', icon: GraduationCap },
    { name: 'book-open', icon: BookOpen },
    { name: 'pen-tool', icon: PenTool },
    { name: 'palette', icon: Palette },
    { name: 'camera', icon: Camera },
    { name: 'music', icon: Music },
    { name: 'film', icon: Film },
    { name: 'gamepad-2', icon: Gamepad2 },
    { name: 'puzzle', icon: Puzzle },
    { name: 'trophy', icon: Trophy },
    { name: 'plane', icon: Plane },
    { name: 'car', icon: Car },
    { name: 'map-pin', icon: MapPin },
    { name: 'globe-2', icon: Globe2 },
    { name: 'mountain', icon: Mountain },
    { name: 'tent', icon: Tent },
    { name: 'flame', icon: Flame },
    { name: 'zap', icon: Zap },
];

const ICON_BY_NAME = new Map(PROJECT_ICON_OPTIONS.map((option) => [option.name, option.icon]));

export function resolveProjectIcon(name: string | null | undefined): LucideIcon {
    return (name && ICON_BY_NAME.get(name)) || Folder;
}

export function projectIconLabel(name: string): string {
    return name
        .split('-')
        .filter((part) => !/^\d+$/.test(part))
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ');
}

/** A project's icon, tinted with its color (custom color, else its Area's). */
export function ProjectIcon({
    name,
    color,
    className,
}: {
    name: string | null | undefined;
    color?: string;
    className?: string;
}) {
    const Icon = resolveProjectIcon(name);
    return (
        <Icon
            aria-hidden="true"
            data-project-icon={name ?? DEFAULT_PROJECT_ICON}
            className={cn('h-4 w-4 shrink-0', className)}
            style={color ? { color } : undefined}
        />
    );
}

const EMPTY_PINS: string[] = [];
const EMPTY_ICONS: Record<string, string> = {};

/**
 * Pins and icons are display preferences, so they live in `settings.appearance`
 * (synced with the other appearance settings when that sync group is on) rather
 * than on the Project record shared with the mobile apps.
 */
export function useProjectAppearance() {
    const appearance = useTaskStore((state) => state.settings.appearance);
    const updateSettings = useTaskStore((state) => state.updateSettings);
    const pinnedProjectIds = appearance?.pinnedProjectIds ?? EMPTY_PINS;
    const projectIcons = appearance?.projectIcons ?? EMPTY_ICONS;

    const updateAppearance = useCallback((patch: Partial<AppearanceSettings>) => {
        const current = useTaskStore.getState().settings.appearance ?? {};
        return updateSettings({ appearance: { ...current, ...patch } });
    }, [updateSettings]);

    const pinnedSet = useMemo(() => new Set(pinnedProjectIds), [pinnedProjectIds]);

    const isProjectPinned = useCallback((projectId: string) => pinnedSet.has(projectId), [pinnedSet]);

    const toggleProjectPin = useCallback((projectId: string) => {
        const current = useTaskStore.getState().settings.appearance?.pinnedProjectIds ?? [];
        const next = current.includes(projectId)
            ? current.filter((id) => id !== projectId)
            : [...current, projectId];
        return updateAppearance({ pinnedProjectIds: next });
    }, [updateAppearance]);

    const setProjectIcon = useCallback((projectId: string, iconName: string | null) => {
        const current = { ...(useTaskStore.getState().settings.appearance?.projectIcons ?? {}) };
        if (!iconName || iconName === DEFAULT_PROJECT_ICON) delete current[projectId];
        else current[projectId] = iconName;
        return updateAppearance({ projectIcons: current });
    }, [updateAppearance]);

    return { pinnedProjectIds, projectIcons, isProjectPinned, toggleProjectPin, setProjectIcon };
}
