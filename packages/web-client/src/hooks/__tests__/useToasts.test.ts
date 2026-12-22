import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useToasts } from '../useToasts';

describe('useToasts', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('starts with an empty toast list', () => {
    const { result } = renderHook(() => useToasts());
    expect(result.current.toasts).toEqual([]);
  });

  it('adds a toast and auto-dismisses it after the timeout', () => {
    const { result } = renderHook(() => useToasts(4000));

    act(() => result.current.addToast('hello'));
    expect(result.current.toasts).toHaveLength(1);
    expect(result.current.toasts[0]!.msg).toBe('hello');

    act(() => vi.advanceTimersByTime(3999));
    expect(result.current.toasts).toHaveLength(1);

    act(() => vi.advanceTimersByTime(1));
    expect(result.current.toasts).toHaveLength(0);
  });

  it('honours a custom dismiss timeout', () => {
    const { result } = renderHook(() => useToasts(100));
    act(() => result.current.addToast('quick'));
    expect(result.current.toasts).toHaveLength(1);
    act(() => vi.advanceTimersByTime(100));
    expect(result.current.toasts).toHaveLength(0);
  });

  it('dismisses multiple toasts independently', () => {
    const { result } = renderHook(() => useToasts(500));
    act(() => {
      result.current.addToast('one');
      result.current.addToast('two');
    });
    expect(result.current.toasts).toHaveLength(2);
    act(() => vi.advanceTimersByTime(500));
    expect(result.current.toasts).toHaveLength(0);
  });

  it('clears pending dismiss timers on unmount', () => {
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    const { result, unmount } = renderHook(() => useToasts(500));
    act(() => {
      result.current.addToast('unmount me');
    });
    unmount();
    expect(clearSpy).toHaveBeenCalled();
    clearSpy.mockRestore();
  });

  it('caps simultaneous visible toasts at 5', () => {
    const { result } = renderHook(() => useToasts(4000));
    act(() => {
      for (let i = 1; i <= 7; i++) {
        result.current.addToast(`toast-${i}`);
      }
    });
    expect(result.current.toasts).toHaveLength(5);
    expect(result.current.toasts.map(t => t.msg)).toEqual([
      'toast-3',
      'toast-4',
      'toast-5',
      'toast-6',
      'toast-7',
    ]);
  });
});