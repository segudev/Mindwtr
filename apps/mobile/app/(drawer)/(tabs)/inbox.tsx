import { useMemo, useState } from 'react';
import { useStartupScreenReady } from '@/hooks/use-startup-screen-ready';
import { WidgetLaunchDestination } from '@/hooks/use-widget-launch';
import { Platform, ScrollView, Text, View, StyleSheet, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { Brain, ListChecks } from 'lucide-react-native';

import { buildInboxScreenModel, getInboxQuickControls, resolveNonDoneTaskSortBy, selectProcessInboxQueue, useTaskStore } from '@mindwtr/core';
import { TaskList, type TaskListGroupBy } from '../../../components/task-list';
import { InboxProcessingModal } from '../../../components/inbox-processing-modal';
import { ErrorBoundary } from '../../../components/ErrorBoundary';

import { useLanguage } from '../../../contexts/language-context';
import { useThemeColors } from '@/hooks/use-theme-colors';
import { useThemeTokens } from '@/hooks/use-theme-tokens';
import { useFilledButtonColors } from '@/hooks/use-filled-button-colors';
import { CompactText } from '@/components/compact-text';
import { useTaskDisplayClock } from '@/hooks/use-task-display-clock';
import { useQuickCapture } from '../../../contexts/quick-capture-context';
import { dismissMobileHint } from '@/lib/onboarding-hints';

export default function InboxScreen() {
  const onStartupLayout = useStartupScreenReady('inbox');
  const settings = useTaskStore((state) => state.settings);
  const tasks = useTaskStore((state) => state.tasks);
  const projects = useTaskStore((state) => state.projects);
  const android = Platform.OS === 'android';
  const areas = useTaskStore((state) => state.areas);
  const updateSettings = useTaskStore((state) => state.updateSettings);
  const [areaId, setAreaId] = useState('');
  const { t } = useLanguage();
  const tc = useThemeColors();
  const tokens = useThemeTokens();
  const filledButton = useFilledButtonColors();


  const processButtonBg = tokens.isMaterial ? filledButton.backgroundColor : `${tc.tint}29`;
  const processButtonBorder = tokens.isMaterial ? 'transparent' : tc.tint;
  const processLabelColor = tokens.isMaterial ? (filledButton.textColor ?? tc.onTint) : tc.text;
  const processIconColor = tokens.isMaterial ? (filledButton.textColor ?? tc.onTint) : tc.tint;
  const { openQuickCapture } = useQuickCapture();
  const router = useRouter();
  const [showProcessing, setShowProcessing] = useState(false);
  const [groupBy, setGroupBy] = useState<TaskListGroupBy>('none');
  const displayRevision = useTaskDisplayClock(tasks.some((task) => task.status === 'someday' && Boolean(task.reviewAt)));
  const processingCount = useMemo(
    () => {
      void displayRevision;
      return selectProcessInboxQueue(tasks, projects).length;
    },
    [displayRevision, projects, tasks],
  );
  const screen = buildInboxScreenModel({ count: processingCount, settings, t });
  const controls = useMemo(() => android ? getInboxQuickControls(areas, settings, t) : null, [android, areas, settings, t]);
  const activeAreaId = controls?.areas.some(area => area.id === areaId) ? areaId : '';
  const sortBy = resolveNonDoneTaskSortBy(settings?.taskSortBy, settings);
  const choice = (id: string, label: string, selected: boolean, onPress: () => void) => (
    <TouchableOpacity key={id} accessibilityRole="radio" accessibilityState={{ checked: selected }}
      accessibilityLabel={label} onPress={onPress} style={styles.choiceTarget}>
      <Text style={[styles.choice, { color: selected ? tc.tint : tc.secondaryText, backgroundColor: selected ? tc.filterBg : 'transparent' }]}>{label}</Text>
    </TouchableOpacity>
  );
  const processScope = activeAreaId ? ' · ' + screen.scopeLabel : '';
  const inboxScopeHint = (
    <View style={styles.scopeHint}>
      <CompactText style={[styles.scopeHintText, { color: tc.secondaryText }]}>
        {screen.scopeLabel}
      </CompactText>
    </View>
  );


  const mindSweepPill = (
    <TouchableOpacity
      style={[styles.mindSweepPill, { borderColor: tc.border, backgroundColor: tc.filterBg }]}
      onPress={() => router.push('/mind-sweep-modal')}
      accessibilityRole="button"
      accessibilityLabel={screen.mindSweep.label}
    >
      <Brain size={18} color={tc.secondaryText} strokeWidth={2} />
      <CompactText
        style={[styles.mindSweepLabel, { color: tc.secondaryText }]}
        numberOfLines={2}
      >
        {screen.mindSweep.label}
      </CompactText>
    </TouchableOpacity>
  );


  const primaryActionRow = (
    <>
    <View style={styles.actionRow}>
      {screen.process ? (
        <TouchableOpacity
          style={[styles.processButton, { backgroundColor: processButtonBg, borderColor: processButtonBorder }]}
          onPress={() => {
            void dismissMobileHint('inbox-project');
            setShowProcessing(true);
          }}
          accessibilityRole="button"
          accessibilityLabel={screen.process.accessibilityLabel}
        >
          <ListChecks size={18} color={processIconColor} strokeWidth={2.2} />
          <CompactText
            style={[styles.actionLabel, { color: processLabelColor }]}
            numberOfLines={2}
          >
            {screen.process.label}
          </CompactText>
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          style={[styles.processButton, { backgroundColor: processButtonBg, borderColor: processButtonBorder }]}
          onPress={() => router.push('/mind-sweep-modal')}
          accessibilityRole="button"
          accessibilityLabel={screen.mindSweep.label}
        >
          <Brain size={18} color={processIconColor} strokeWidth={2.2} />
          <CompactText
            style={[styles.actionLabel, { color: processLabelColor }]}
            numberOfLines={2}
          >
            {screen.mindSweep.label}
          </CompactText>
        </TouchableOpacity>
      )}
    </View>
    </>
  );

  return (
    <View onLayout={onStartupLayout} style={[styles.container, { backgroundColor: tc.bg }]}>
      <WidgetLaunchDestination path="/inbox" />
      <TaskList
        statusFilter="inbox"
        title={screen.title}
        showHeader={false}
        enableBulkActions
        enableInboxBulkOrganize
        onEmptyAction={() => activeAreaId ? setAreaId('') : openQuickCapture({ autoRecord: screen.autoRecord })}
        headerAccessory={!android && screen.mindSweep.placement === 'accessory' ? mindSweepPill : undefined}
        groupBy={groupBy}
        onChangeGroupBy={setGroupBy}
        androidInbox={android}
        inboxAreaId={activeAreaId}
        leadingAccessory={controls && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="radiogroup" accessibilityLabel={t('sort.label')}>
            {controls.sorts.map(option => choice(option.value, option.label, sortBy === option.value, () => { void updateSettings({ taskSortBy: option.value }); }))}
          </ScrollView>
        )}
        primaryActionRow={controls ? (
          <View style={styles.androidHeading}>
            <View style={styles.androidActions}>
              <Text accessibilityRole="header" style={[styles.heading, { color: tc.text }]}>{screen.title}</Text>
              {screen.process && <TouchableOpacity accessibilityRole="button" accessibilityLabel={screen.process.accessibilityLabel + processScope}
                style={[styles.processPill, { backgroundColor: tc.filterBg }]} onPress={() => {
                  void dismissMobileHint('inbox-project');
                  setShowProcessing(true);
                }}><Text style={{ color: tc.tint, fontWeight: '600' }}>{screen.process.label + processScope}</Text></TouchableOpacity>}
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={screen.mindSweep.label}
                style={styles.sweepIcon} onPress={() => router.push('/mind-sweep-modal')}>
                <Brain size={21} color={tc.secondaryText} />
              </TouchableOpacity>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="radiogroup" accessibilityLabel={screen.scopeLabel}>
              {controls.areas.map(area => choice(area.id, area.label, area.id === activeAreaId, () => setAreaId(area.id)))}
            </ScrollView>
          </View>
        ) : primaryActionRow}
        listHeaderComponent={android ? undefined : inboxScopeHint}
        defaultEditTab="task"
      />
      <ErrorBoundary>
        <InboxProcessingModal
          visible={showProcessing}
          onClose={() => setShowProcessing(false)}
        />
      </ErrorBoundary>
    </View>
  );
}

const styles = StyleSheet.create({
  androidHeading: { paddingHorizontal: 16, paddingTop: 6 },
  androidActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  heading: { fontSize: 28, fontWeight: '700', marginEnd: 'auto' },
  processPill: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 22 },
  sweepIcon: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  choiceTarget: { minHeight: 44, justifyContent: 'center' },
  choice: { fontSize: 14, fontWeight: '600', paddingVertical: 5, paddingHorizontal: 10, borderRadius: 12, overflow: 'hidden' },
  container: {
    flex: 1,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 8,
    paddingHorizontal: 16,


    paddingTop: 6,

    paddingBottom: 0,
  },
  scopeHint: {
    alignItems: 'flex-start',
    paddingHorizontal: 16,


    paddingTop: 0,
    paddingBottom: 8,
  },
  scopeHintText: {
    fontSize: 13,
    fontWeight: '600',
  },
  processButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth * 2,
  },
  actionLabel: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
  mindSweepPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
    borderWidth: 1,
  },
  mindSweepLabel: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
});
