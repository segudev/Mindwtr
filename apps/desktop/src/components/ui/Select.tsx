import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type KeyboardEvent } from 'react';
import { cn } from '../../lib/utils';
import { ModalPortal } from '../ModalPortal';
import { useDropdownPosition } from './use-dropdown-position';

type SelectProps = ComponentPropsWithoutRef<'select'>;

export function Select({ className, children, ...props }: SelectProps) {
    const [open, setOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState(-1);
    const [options, setOptions] = useState<HTMLOptionElement[]>([]);
    const triggerRef = useRef<HTMLSelectElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const searchRef = useRef({ text: '', at: 0 });
    const listboxId = useId();
    const { fixedDropdownStyle, listMaxHeight } = useDropdownPosition({
        open,
        containerRef: triggerRef,
        dropdownRef: menuRef,
        minWidth: 144,
    });

    const visibleOptions = options.filter((option) => !option.hidden && !option.closest('optgroup[hidden]'));
    const enabledOptions = visibleOptions.filter((option) => !option.disabled && !option.closest('optgroup[disabled]'));
    const optionId = (index: number) => `${listboxId}-${index}`;

    const close = () => {
        setOpen(false);
        searchRef.current = { text: '', at: 0 };
    };

    useEffect(() => {
        if (!open) return;
        const outside = (event: PointerEvent) => {
            if (!(event.target instanceof Node)) return;
            if (!triggerRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) close();
        };
        document.addEventListener('pointerdown', outside, true);
        return () => document.removeEventListener('pointerdown', outside, true);
    }, [open]);

    useLayoutEffect(() => {
        if (open) setOptions(Array.from(triggerRef.current?.options ?? []));
    }, [open, children, props.value]);

    useLayoutEffect(() => {
        if (open) menuRef.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' });
    }, [open, activeIndex, options]);

    const show = () => {
        const select = triggerRef.current;
        if (!select || select.disabled) return;
        const available = Array.from(select.options).filter((option) =>
            !option.hidden && !option.disabled && !option.closest('optgroup[hidden], optgroup[disabled]'),
        );
        setActiveIndex(available.find((option) => option.selected)?.index ?? available[0]?.index ?? -1);
        setOpen(true);
    };

    const choose = (index: number) => {
        const select = triggerRef.current;
        if (select && enabledOptions.some((option) => option.index === index) && select.selectedIndex !== index) {
            select.selectedIndex = index;
            select.dispatchEvent(new Event('input', { bubbles: true }));
            select.dispatchEvent(new Event('change', { bubbles: true }));
        }
        close();
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLSelectElement>) => {
        if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey) return;
        const key = event.key;
        const navigating = ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key);
        const selecting = key === 'Enter' || key === ' ';
        if (!open) {
            if (navigating || selecting) {
                event.preventDefault();
                event.stopPropagation();
                show();
            }
            return;
        }

        if (key === 'Tab') {
            close();
            return;
        }

        const searching = key.length === 1 && !event.altKey && !selecting;
        if (key !== 'Escape' && !navigating && !selecting && !searching) return;
        event.preventDefault();
        event.stopPropagation();

        if (key === 'Escape') {
            close();
        } else if (searching) {
            const now = Date.now();
            const previous = now - searchRef.current.at < 700 ? searchRef.current.text : '';
            const text = previous + key.toLocaleLowerCase();
            searchRef.current = { text, at: now };
            const match = enabledOptions.find((option) => option.label.toLocaleLowerCase().startsWith(text));
            if (match) setActiveIndex(match.index);
        } else if (selecting) {
            choose(activeIndex);
        } else if (enabledOptions.length > 0) {
            const current = enabledOptions.findIndex((option) => option.index === activeIndex);
            const next = key === 'Home' ? 0 : key === 'End' ? enabledOptions.length - 1
                : key === 'ArrowDown' ? Math.min(current + 1, enabledOptions.length - 1)
                    : current < 0 ? enabledOptions.length - 1 : Math.max(current - 1, 0);
            setActiveIndex(enabledOptions[next].index);
        }
    };

    if (props.multiple || (props.size ?? 1) > 1) return <select {...props} className={className}>{children}</select>;

    return (
        <>
            <select
                {...props}
                ref={triggerRef}
                className={cn('desktop-select', className)}
                aria-expanded={open}
                aria-controls={open ? listboxId : undefined}
                aria-activedescendant={open && visibleOptions.some((option) => option.index === activeIndex) ? optionId(activeIndex) : undefined}
                onPointerDown={(event) => {
                    if (event.button !== 0 || props.disabled) return;
                    event.preventDefault();
                    event.currentTarget.focus();
                    if (open) close();
                    else show();
                }}
                onClick={(event) => {
                    event.preventDefault();
                    if (event.detail === 0 && !open) show();
                }}
                onKeyDown={handleKeyDown}
                onBlur={close}
            >
                {children}
            </select>
            {open && !props.disabled && (
                <ModalPortal>
                    <div
                        ref={menuRef}
                        id={listboxId}
                        role="listbox"
                        aria-label={props['aria-label']}
                        aria-labelledby={props['aria-labelledby']}
                        className="desktop-select-menu z-[100] overflow-auto"
                        data-selector-dropdown="true"
                        style={{ ...fixedDropdownStyle, maxHeight: listMaxHeight }}
                        onPointerDown={(event) => event.preventDefault()}
                    >
                        {visibleOptions.map((option, index) => {
                            const group = option.closest('optgroup');
                            const previousGroup = visibleOptions[index - 1]?.closest('optgroup');
                            const disabled = option.disabled || Boolean(group?.disabled);
                            return (
                                <div key={option.index} role="presentation">
                                    {group && group !== previousGroup && (
                                        <div className="desktop-select-group" aria-hidden="true">{group.label}</div>
                                    )}
                                    <div
                                        role="option"
                                        id={optionId(option.index)}
                                        aria-selected={option.selected}
                                        aria-disabled={disabled || undefined}
                                        data-active={option.index === activeIndex}
                                        className="desktop-select-option"
                                        onClick={() => choose(option.index)}
                                    >
                                        {option.label}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </ModalPortal>
            )}
        </>
    );
}
