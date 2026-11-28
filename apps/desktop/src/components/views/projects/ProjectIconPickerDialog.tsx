import { useId, useMemo, useState } from 'react';
import { Ban, Check } from 'lucide-react';
import { AREA_PRESET_COLORS, einkSafeColor, getProjectAccentColor, tFallback, useTaskStore, type Area, type Project } from '@mindwtr/core';
import { Button } from '../../ui/Button';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '../../ui/Dialog';
import { cn } from '../../../lib/utils';
import { reportError } from '../../../lib/report-error';
import { DEFAULT_PROJECT_ICON, PROJECT_ICON_OPTIONS, ProjectIcon, projectIconLabel, useProjectAppearance } from './project-icons';

type Translate = (key: string) => string;

export function ProjectIconPickerDialog({
    project,
    areaById,
    t,
    onClose,
}: {
    project: Project;
    areaById: ReadonlyMap<string, Area>;
    t: Translate;
    onClose: () => void;
}) {
    const titleId = useId();
    const theme = useTaskStore((state) => state.settings.theme);
    const updateProject = useTaskStore((state) => state.updateProject);
    const { projectIcons, setProjectIcon } = useProjectAppearance();
    const [iconName, setIconName] = useState(projectIcons[project.id] ?? DEFAULT_PROJECT_ICON);
    const [color, setColor] = useState<string | null>(project.colorOverride ?? null);
    const [saving, setSaving] = useState(false);

    const swatches = useMemo(() => {
        const presets: string[] = [...AREA_PRESET_COLORS];
        const current = project.colorOverride?.toLowerCase();
        if (current && !presets.includes(current)) presets.push(current);
        return presets;
    }, [project.colorOverride]);

    const previewColor = color
        ? einkSafeColor(color, theme)
        : getProjectAccentColor({ ...project, colorOverride: null }, areaById, theme) ?? undefined;

    const save = async () => {
        setSaving(true);
        try {
            await setProjectIcon(project.id, iconName);
            if ((project.colorOverride ?? null) !== color) {
                await updateProject(project.id, { colorOverride: color });
            }
            onClose();
        } catch (error) {
            reportError('Failed to save project icon', error);
            setSaving(false);
        }
    };

    const swatchClass = (selected: boolean) => cn(
        'flex h-7 w-7 items-center justify-center rounded-full border outline-none transition-[border-color,transform] focus-visible:ring-2 focus-visible:ring-primary/40 active:scale-95',
        selected ? 'border-foreground/60' : 'border-transparent hover:border-border',
    );

    return (
        <Dialog onClose={onClose} labelledBy={titleId} panelClassName="max-w-[30rem]">
            <DialogHeader className="flex items-center gap-3 border-b border-border/60 px-5 py-4">
                <span
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px]"
                    style={{
                        color: previewColor,
                        backgroundColor: 'color-mix(in srgb, currentColor 14%, transparent)',
                    }}
                    data-project-icon-preview
                >
                    <ProjectIcon name={iconName} className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                    <h2 id={titleId} className="text-base font-semibold tracking-tight">
                        {tFallback(t, 'projects.iconPickerTitle', 'Project icon')}
                    </h2>
                    <p className="truncate text-sm text-muted-foreground">{project.title}</p>
                </div>
            </DialogHeader>
            <DialogBody className="space-y-4 px-5 py-4">
                <div>
                    <div className="mb-2 text-xs font-medium text-muted-foreground">
                        {tFallback(t, 'projects.color', 'Project color')}
                    </div>
                    <div className="flex flex-wrap gap-1" role="group" aria-label={tFallback(t, 'projects.color', 'Project color')}>
                        <button
                            type="button"
                            className={swatchClass(color === null)}
                            aria-pressed={color === null}
                            aria-label={tFallback(t, 'projects.useAreaColor', 'Use Area color')}
                            title={tFallback(t, 'projects.useAreaColor', 'Use Area color')}
                            onClick={() => setColor(null)}
                        >
                            <span className="flex h-5 w-5 items-center justify-center rounded-full border border-dashed border-muted-foreground/50 text-muted-foreground">
                                <Ban className="h-3 w-3" aria-hidden="true" />
                            </span>
                        </button>
                        {swatches.map((swatch) => (
                            <button
                                key={swatch}
                                type="button"
                                className={swatchClass(color?.toLowerCase() === swatch)}
                                aria-pressed={color?.toLowerCase() === swatch}
                                aria-label={swatch}
                                title={swatch}
                                onClick={() => setColor(swatch)}
                            >
                                <span
                                    className="flex h-5 w-5 items-center justify-center rounded-full text-white"
                                    style={{ backgroundColor: einkSafeColor(swatch, theme) }}
                                >
                                    {color?.toLowerCase() === swatch && <Check className="h-3 w-3" aria-hidden="true" />}
                                </span>
                            </button>
                        ))}
                    </div>
                </div>
                <div>
                    <div className="mb-2 text-xs font-medium text-muted-foreground">
                        {tFallback(t, 'projects.icon', 'Icon')}
                    </div>
                    <div
                        className="grid grid-cols-10 gap-1"
                        role="group"
                        aria-label={tFallback(t, 'projects.icon', 'Icon')}
                        style={{ color: previewColor }}
                    >
                        {PROJECT_ICON_OPTIONS.map(({ name }) => (
                            <button
                                key={name}
                                type="button"
                                aria-pressed={iconName === name}
                                aria-label={projectIconLabel(name)}
                                title={projectIconLabel(name)}
                                className={cn(
                                    'flex aspect-square items-center justify-center rounded-md border outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40',
                                    iconName === name ? 'border-border bg-accent' : 'border-transparent',
                                )}
                                onClick={() => setIconName(name)}
                            >
                                <ProjectIcon name={name} className="h-[18px] w-[18px]" />
                            </button>
                        ))}
                    </div>
                </div>
            </DialogBody>
            <DialogFooter className="flex justify-end gap-2 border-t border-border/60 px-5 py-3">
                <Button variant="ghost" size="sm" onClick={onClose}>{t('common.cancel')}</Button>
                <Button size="sm" onClick={() => { void save(); }} loading={saving}>{t('common.save')}</Button>
            </DialogFooter>
        </Dialog>
    );
}
