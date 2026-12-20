import React, { useEffect, useMemo, useState, type RefObject } from 'react';
import { Platform, Pressable, TextInput, View, ScrollView, type TextInputProps } from 'react-native';
import type { ThemeColors } from '@/hooks/use-theme-colors';
import { CompactText, CompactTextInput } from '../compact-text';
import { acceptCaptureSuggestion, captureAutocompleteSuggestions, captureAutocompleteTrigger, useTaskStore, type CaptureSuggestion, type Project } from '@mindwtr/core';
import { styles } from './quick-capture-sheet.styles';

const recentKey = 'mindwtr:title-recents:v1';
export type TitleChoices = {
  projects: readonly Project[];
  contexts: readonly string[];
  tags: readonly string[];
  onSelectProject?: (id: string) => void;
  onSelectToken?: (token: string) => void;
};

type Props = TextInputProps & TitleChoices & {
  inputRef: RefObject<TextInput | null>;
  tc: Pick<ThemeColors, 'cardBg' | 'border' | 'text'>;
};

export function QuickCaptureTitleInput({ inputRef, projects, contexts, tags, onSelectProject, onSelectToken, tc, value = '', onChangeText, onFocus, onBlur, style, ...props }: Props) {
  const [selection, setSelection] = useState({ start: value.length, end: value.length });
  const [focused, setFocused] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  useEffect(() => {
    if (!focused || Platform.OS !== 'android') return;
    let active = true;
    void import('@/lib/workspace-session-storage').then(async ({ workspaceSessionStorage }) => {
      const data: unknown = JSON.parse(await workspaceSessionStorage.getItem(recentKey) ?? '[]');
      if (active && Array.isArray(data)) {
        setHistory(data.filter((item): item is string => typeof item === 'string').slice(0, 20));
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [focused]);
  const trigger = useMemo(() => focused && selection.start === selection.end
    ? captureAutocompleteTrigger(value, selection.start) : null, [focused, selection, value]);
  const suggestions = useMemo(() => captureAutocompleteSuggestions(trigger, projects, contexts, tags, {
    recent: history, tasks: trigger ? useTaskStore.getState()._allTasks : [],
  }), [trigger, projects, contexts, tags, history]);
  const choose = (suggestion: CaptureSuggestion) => {
    if (!trigger || props.editable === false) return;
    const next = acceptCaptureSuggestion(value, trigger, suggestion, Boolean(onSelectToken));
    if (Platform.OS === 'android') {
      const key = suggestion.kind === 'project' ? suggestion.id : suggestion.label;
      const recent = [key, ...history.filter(item => item.toLowerCase() !== key.toLowerCase())].slice(0, 20);
      setHistory(recent);
      void import('@/lib/workspace-session-storage').then(({ workspaceSessionStorage }) =>
        workspaceSessionStorage.setItem(recentKey, JSON.stringify(recent))).catch(() => undefined);
    }
    if (suggestion.kind === 'project') onSelectProject?.(suggestion.id);
    else onSelectToken?.(suggestion.label);
    onChangeText?.(next.text);
    setSelection({ start: next.caret, end: next.caret });
    requestAnimationFrame(() => inputRef.current?.setNativeProps({ selection: { start: next.caret, end: next.caret } }));
  };
  const Input = onSelectToken ? TextInput : CompactTextInput;
  return (
    <View style={onSelectToken ? undefined : { flex: 1, minWidth: 0 }}>
      <Input {...props} ref={inputRef} value={value} style={onSelectToken ? style : [style, { flex: 0 }]}
        onChangeText={(next) => {
          const caret = Math.max(0, Math.min(next.length, selection.end + next.length - value.length));
          setSelection({ start: caret, end: caret });
          onChangeText?.(next);
        }}
        onSelectionChange={(event) => { setSelection(event.nativeEvent.selection); props.onSelectionChange?.(event); }}
        onFocus={(event) => { setFocused(true); onFocus?.(event); }}
        onBlur={(event) => { setFocused(false); onBlur?.(event); }} />
      {suggestions.length > 0 ? <ScrollView keyboardShouldPersistTaps="always" nestedScrollEnabled accessibilityRole="list" style={{ maxHeight: 192, flexGrow: 0, flexShrink: 0, backgroundColor: tc.cardBg, borderColor: tc.border, borderWidth: 1, borderRadius: 8 }}>
        {suggestions.map((suggestion) => <Pressable key={suggestion.kind === 'project' ? suggestion.id : suggestion.label}
          accessibilityRole="button" accessibilityLabel={suggestion.label} onPress={() => choose(suggestion)} style={[styles.pickerRow, { minHeight: 48 }]}>
          <CompactText numberOfLines={2} style={{ color: tc.text, flexShrink: 1 }}>{suggestion.label}</CompactText>
        </Pressable>)}
      </ScrollView> : null}
    </View>
  );
}
