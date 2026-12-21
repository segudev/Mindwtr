import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ThingsTags } from './ThingsTags';

it('routes collisions and newly created labels to their own draft fields', () => {
    const onChange = vi.fn();
    const onContexts = vi.fn();
    render(<ThingsTags value="#home" contexts="@home" projectId="" areaId=""
        onChange={onChange} onContexts={onContexts} label="Tags" removeLabel="Remove" newTagLabel="New tag" autoFocus={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove @home' }));
    expect(onContexts).toHaveBeenCalledWith('');
    expect(onChange).not.toHaveBeenCalled();
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'editing' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('#home, #editing');
    fireEvent.change(input, { target: { value: '@train' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onContexts).toHaveBeenLastCalledWith('@home, @train');
});
