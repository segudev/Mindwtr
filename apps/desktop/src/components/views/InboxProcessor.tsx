import { createPortal } from 'react-dom';
import { Brain, Play } from 'lucide-react';
import type { AppData, Area, Project, StoreActionResult, Task } from '@mindwtr/core';

import {
    dismissDesktopOnboardingHint,
} from '../../lib/desktop-onboarding-events';
import { InboxProcessingQuickPanel } from '../InboxProcessingQuickPanel';
import { InboxProcessingWizard } from '../InboxProcessingWizard';
import { MindSweepLauncher, MindSweepTrigger } from '../MindSweepModal';
import { ViewChrome } from './list/ViewChrome';
import { useInboxProcessingController } from './inbox/useInboxProcessingController';

type InboxProcessorProps = {
    t: (key: string) => string;
    isInbox: boolean;
    tasks: Task[];
    projects: Project[];
    areas: Area[];
    settings?: AppData['settings'];
    addTask: (title: string, initialProps?: Partial<Task>) => Promise<StoreActionResult>;
    addProject: (title: string, color: string, initialProps?: Partial<Project>) => Promise<Project | null>;
    updateTask: (id: string, updates: Partial<Task>) => Promise<StoreActionResult>;
    deleteTask: (id: string) => Promise<StoreActionResult>;
    allContexts: string[];
    allTags: string[];
    isProcessing: boolean;
    setIsProcessing: (value: boolean) => void;
    onOpenMindSweep?: () => void;
    headerActionsContainer?: HTMLElement | null;
};

export function InboxProcessor({
    t,
    isInbox,
    tasks,
    projects,
    areas,
    settings,
    addTask,
    addProject,
    updateTask,
    deleteTask,
    allContexts,
    allTags,
    isProcessing,
    setIsProcessing,
    onOpenMindSweep,
    headerActionsContainer,
}: InboxProcessorProps) {
    const {
        inboxCount,
        quickPanelProps,
        showStartButton,
        startProcessing,
        wizardProps,
    } = useInboxProcessingController({
        t,
        tasks,
        projects,
        areas,
        settings,
        addProject,
        addTask,
        updateTask,
        deleteTask,
        allContexts,
        allTags,
        isProcessing,
        setIsProcessing,
    });

    if (!isInbox) return null;

    const handleStart = () => {
        dismissDesktopOnboardingHint('inbox-project');
        startProcessing();
    };
    const headerActions = headerActionsContainer && !isProcessing ? createPortal(
        <>
            {showStartButton && (
                <button
                    type="button"
                    data-inbox-process-button
                    onClick={handleStart}
                    aria-label={`${t('process.btn')} (${inboxCount})`}
                    className="inline-flex h-7 items-center gap-1.5 rounded-full bg-primary/10 px-3 text-xs font-medium text-primary transition-colors hover:bg-primary/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 active:scale-[0.97]"
                >
                    <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                    {t('process.btn')}
                    <span className="tabular-nums opacity-70">{inboxCount}</span>
                </button>
            )}
            {onOpenMindSweep && (
                <button
                    type="button"
                    data-inbox-mind-sweep-button
                    onClick={onOpenMindSweep}
                    title={t('mindSweep.launchButton')}
                    aria-label={t('mindSweep.launchButton')}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 active:scale-[0.97]"
                >
                    <Brain className="h-4 w-4" aria-hidden="true" />
                </button>
            )}
        </>,
        headerActionsContainer,
    ) : null;

    return (
        <>
            <ViewChrome>
                {headerActions}
                {showStartButton && headerActionsContainer === undefined && (
                    <div className="flex flex-wrap items-stretch gap-2">
                        <button
                            onClick={handleStart}
                            className="flex flex-1 items-center justify-center gap-2 whitespace-nowrap bg-primary px-4 py-3 font-medium text-primary-foreground transition-colors hover:bg-primary/90 rounded-lg"
                        >
                            <Play className="w-4 h-4" />
                            {t('process.btn')} ({inboxCount})
                        </button>
                        {onOpenMindSweep ? (
                            <MindSweepTrigger t={t} onOpen={onOpenMindSweep} variant="secondary" />
                        ) : (
                            <MindSweepLauncher t={t} addTask={addTask} variant="secondary" />
                        )}
                    </div>
                )}
            </ViewChrome>

            {quickPanelProps ? (
                <InboxProcessingQuickPanel {...quickPanelProps} />
            ) : (
                <InboxProcessingWizard
                    key={wizardProps.processingTask?.id ?? 'idle'}
                    {...wizardProps}
                />
            )}
        </>
    );
}
