import { useMemo } from 'react';
import { einkSafeColor, getProjectAccentColor, DEFAULT_AREA_COLOR, tFallback, useTaskStore, type Area } from '@mindwtr/core';
import { cn } from '../lib/utils';
import { useUiStore } from '../store/ui-store';
import { ProjectIcon, useProjectAppearance } from './views/projects/project-icons';

/**
 * Projects the person pinned (from the project list's context menu), shown
 * under the first sidebar group. Renders nothing until a project is pinned.
 */
export function SidebarPinnedProjects({
    t,
    collapsed,
    isProjectsViewActive,
    onOpenProjects,
}: {
    t: (key: string) => string;
    collapsed: boolean;
    isProjectsViewActive: boolean;
    onOpenProjects: () => void;
}) {
    const projects = useTaskStore((state) => state.projects);
    const areas = useTaskStore((state) => state.areas);
    const theme = useTaskStore((state) => state.settings.theme);
    const selectedProjectId = useUiStore((state) => state.projectView.selectedProjectId);
    const setProjectView = useUiStore((state) => state.setProjectView);
    const { pinnedProjectIds, projectIcons } = useProjectAppearance();

    const areaById = useMemo(() => new Map<string, Area>(areas.map((area) => [area.id, area])), [areas]);
    const pinnedProjects = useMemo(() => {
        const byId = new Map(projects.map((project) => [project.id, project]));
        return pinnedProjectIds
            .map((id) => byId.get(id))
            .filter((project): project is NonNullable<typeof project> => Boolean(
                project && !project.deletedAt && project.status !== 'archived',
            ));
    }, [pinnedProjectIds, projects]);

    if (pinnedProjects.length === 0) return null;
    const label = tFallback(t, 'nav.pinnedProjects', 'Pinned');

    return (
        <div className="space-y-1 pt-3" data-sidebar-pinned-projects role="group" aria-label={label}>
            {!collapsed && (
                <div className="flex h-7 items-center px-2.5 text-sm font-semibold text-foreground">
                    <span>{label}</span>
                </div>
            )}
            {pinnedProjects.map((project) => {
                const isActive = isProjectsViewActive && selectedProjectId === project.id;
                const color = getProjectAccentColor(project, areaById, theme) ?? einkSafeColor(DEFAULT_AREA_COLOR, theme);
                return (
                    <button
                        key={project.id}
                        type="button"
                        data-sidebar-pinned-project={project.id}
                        onClick={() => {
                            setProjectView({ selectedProjectId: project.id });
                            onOpenProjects();
                        }}
                        className={cn(
                            'w-full flex items-center rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-inset',
                            isActive ? 'bg-primary/5 text-primary' : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground',
                            collapsed ? 'h-10 justify-center px-2' : 'h-9 gap-2.5 px-2.5',
                        )}
                        aria-current={isActive ? 'page' : undefined}
                        title={project.title}
                    >
                        <ProjectIcon name={projectIcons[project.id]} color={color} />
                        {!collapsed && <span className="truncate">{project.title}</span>}
                    </button>
                );
            })}
        </div>
    );
}
