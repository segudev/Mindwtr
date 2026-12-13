import './components/things/things.css';
import { thingsDesktop } from './lib/things-desktop';
import { QuickAddModal } from './components/QuickAddModal';

export function QuickAddWindowApp() {
    return (
        <div data-things-quick-window={thingsDesktop || undefined} className="h-full bg-transparent text-foreground">
            <QuickAddModal standaloneWindow />
        </div>
    );
}
