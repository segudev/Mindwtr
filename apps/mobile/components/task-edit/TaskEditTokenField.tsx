import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { Tag } from 'lucide-react-native';
import { FieldHeading } from './FieldHeading';
import { TokenPicker } from '../TokenPicker';
import type { TaskEditFieldRendererProps } from './TaskEditFieldRenderer.types';

export function TaskEditTokenField({
    selectedContextTokens, selectedTagTokens, contextSuggestionPool, tagSuggestionPool,
    toggleQuickContextToken, toggleQuickTagToken, styles, t, tc,
}: TaskEditFieldRendererProps) {
    const selected = [...selectedContextTokens, ...selectedTagTokens];
    const toggle = (token: string) => token.startsWith('@') ? toggleQuickContextToken(token) : toggleQuickTagToken(token);
    const label = t('taskEdit.tagsLabel');
    return <View style={styles.formGroup}>
        <FieldHeading icon={Tag} label={label} iconColor={tc.secondaryText} labelStyle={[styles.label, { color: tc.secondaryText }]} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {selected.map(token => <TouchableOpacity key={token} accessibilityRole="button"
                accessibilityLabel={t('common.remove') + ' ' + token} onPress={() => toggle(token)}
                style={[styles.quickTokenChip, { backgroundColor: tc.filterBg, borderColor: tc.border }]}>
                <Text style={{ color: tc.text }}>{token} ×</Text>
            </TouchableOpacity>)}
        </View>
        <TokenPicker t={t} tc={tc} label={label} universal tokens={[...(contextSuggestionPool ?? []), ...(tagSuggestionPool ?? [])]}
            selected={selected} onToggle={toggle} />
    </View>;
}
