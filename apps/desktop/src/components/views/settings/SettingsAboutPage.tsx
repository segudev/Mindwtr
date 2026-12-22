import { ExternalLink } from 'lucide-react';
import { getDocsGuideUrl } from '@mindwtr/core';

type SettingsAboutPageProps = {
    t: Record<'version' | 'license' | 'github' | 'documentation', string>;
    appVersion: string;
    onOpenLink: (url: string) => void;
};

export function SettingsAboutPage({ t, appVersion, onOpenLink }: SettingsAboutPageProps) {
    return (
        <div className="bg-muted/30 rounded-lg p-6 space-y-4 border border-border">
            <div data-settings-key="version" className="flex justify-between items-center">
                <span className="text-muted-foreground">{t.version}</span>
                <span className="font-mono bg-muted px-2 py-1 rounded text-sm">v{appVersion}</span>
            </div>
            <div className="border-t border-border/50"></div>
            <div data-settings-key="documentation" className="flex justify-between items-center">
                <span className="text-muted-foreground">{t.documentation}</span>
                <button
                    onClick={() => onOpenLink(getDocsGuideUrl(''))}
                    className="text-primary hover:underline flex items-center gap-1"
                >
                    docs.mindwtr.app
                    <ExternalLink className="w-3 h-3" />
                </button>
            </div>
            <div className="border-t border-border/50"></div>
            <div data-settings-key="github" className="flex justify-between items-center">
                <span className="text-muted-foreground">{t.github}</span>
                <button
                    onClick={() => onOpenLink('https://github.com/dongdongbh/Mindwtr')}
                    className="text-primary hover:underline flex items-center gap-1"
                >
                    github.com/dongdongbh/Mindwtr
                    <ExternalLink className="w-3 h-3" />
                </button>
            </div>
            <div className="border-t border-border/50"></div>
            <div data-settings-key="license" className="flex justify-between items-center">
                <span className="text-muted-foreground">{t.license}</span>
                <span className="font-medium">AGPL-3.0</span>
            </div>
        </div>
    );
}
