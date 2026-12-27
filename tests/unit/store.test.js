/** @file Store tests — init, getters, actions, subscribers */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  init, getAll, getById, getByField, add, update, remove,
  subscribe, setSyncAdapter, mergeRemote, _reset, ENTITY_TYPES,
  getActiveFarmId, setActiveFarm, getVisibleEvents,
} from '../../src/data/store.js';

// Simple entity helpers for testing
const validateOk = () => ({ valid: true, errors: [] });
const validateFail = () => ({ valid: false, errors: ['missing name'] });
const toSb = (r) => ({ ...r });

describe('store', () => {
  beforeEach(() => {
    localStorage.clear();
    _reset();
  });

  describe('ENTITY_TYPES', () => {
    it('has 79 entity types (13 client-safe assistant artifacts; #451 adds 2 read-only history types; #449 adds 2 dairy types; #436 adds 2 held plan types; #377 adds 1 held lock type; #612 Part 2 adds 1 held lactation-period type; released 077 adds grazing seasons, supplement logs, and certification attachments; released 079 adds weight refresh runs)', () => {
      expect(ENTITY_TYPES).toHaveLength(79); // includes released 079 weightRefreshRuns
    });
  });

  describe('init', () => {
    it('loads data from localStorage', () => {
      localStorage.setItem('gtho_v2_locations', JSON.stringify([
        { id: '1', name: 'Paddock A' },
      ]));
      init();
      expect(getAll('locations')).toHaveLength(1);
      expect(getAll('locations')[0].name).toBe('Paddock A');
    });

    it('starts empty when localStorage is empty', () => {
      init();
      expect(getAll('locations')).toEqual([]);
    });
  });

  describe('getters', () => {
    it('getAll returns a copy, not reference', () => {
      const record = { id: '1', name: 'Test' };
      add('locations', record, validateOk);
      const result = getAll('locations');
      result.push({ id: 'rogue' });
      expect(getAll('locations')).toHaveLength(1);
    });

    it('getById returns a copy', () => {
      const record = { id: '1', name: 'Test' };
      add('locations', record, validateOk);
      const result = getById('locations', '1');
      result.name = 'Modified';
      expect(getById('locations', '1').name).toBe('Test');
    });

    it('getById returns undefined for missing id', () => {
      expect(getById('locations', 'nope')).toBeUndefined();
    });

    it('getByField filters correctly', () => {
      add('locations', { id: '1', name: 'A', farmId: 'f1' }, validateOk);
      add('locations', { id: '2', name: 'B', farmId: 'f2' }, validateOk);
      add('locations', { id: '3', name: 'C', farmId: 'f1' }, validateOk);
      expect(getByField('locations', 'farmId', 'f1')).toHaveLength(2);
    });
  });

  describe('actions', () => {
    it('add validates before mutating', () => {
      expect(() => add('locations', { id: '1' }, validateFail)).toThrow('Validation failed');
      expect(getAll('locations')).toHaveLength(0);
    });

    it('add persists to localStorage', () => {
      add('locations', { id: '1', name: 'Test' }, validateOk);
      const stored = JSON.parse(localStorage.getItem('gtho_v2_locations'));
      expect(stored).toHaveLength(1);
    });

    it('add queues sync when adapter is set', () => {
      const pushMock = vi.fn().mockResolvedValue({ id: '1', success: true });
      setSyncAdapter({ push: pushMock });

      add('locations', { id: '1', name: 'Test' }, validateOk, toSb, 'locations');
      expect(pushMock).toHaveBeenCalledWith('locations', { id: '1', name: 'Test' }, 'insert');
    });

    it('update validates before mutating', () => {
      add('locations', { id: '1', name: 'Test' }, validateOk);
      expect(() => update('locations', '1', { name: '' }, validateFail)).toThrow('Validation failed');
    });

    it('update modifies record in place', () => {
      add('locations', { id: '1', name: 'Old' }, validateOk);
      update('locations', '1', { name: 'New' }, validateOk);
      expect(getById('locations', '1').name).toBe('New');
    });

    it('update throws for missing id', () => {
      expect(() => update('locations', 'nope', {}, validateOk)).toThrow('not found');
    });

    it('remove deletes record', () => {
      add('locations', { id: '1', name: 'Test' }, validateOk);
      remove('locations', '1');
      expect(getAll('locations')).toHaveLength(0);
    });

    it('remove persists to localStorage', () => {
      add('locations', { id: '1', name: 'Test' }, validateOk);
      remove('locations', '1');
      const stored = JSON.parse(localStorage.getItem('gtho_v2_locations'));
      expect(stored).toHaveLength(0);
    });
  });

  describe('subscribers', () => {
    // OI-0151: notify is microtask-coalesced outside an explicit batch.
    // Each test awaits a microtask before asserting on subscriber call counts.
    it('subscribe is called on add', async () => {
      const cb = vi.fn();
      subscribe('locations', cb);
      add('locations', { id: '1', name: 'Test' }, validateOk);
      await Promise.resolve();
      expect(cb).toHaveBeenCalledTimes(1);
      expect(cb).toHaveBeenCalledWith([{ id: '1', name: 'Test' }]);
    });

    it('subscribe is called on update', async () => {
      add('locations', { id: '1', name: 'Old' }, validateOk);
      await Promise.resolve();
      const cb = vi.fn();
      subscribe('locations', cb);
      update('locations', '1', { name: 'New' }, validateOk);
      await Promise.resolve();
      expect(cb).toHaveBeenCalledTimes(1);
    });

    it('subscribe is called on remove', async () => {
      add('locations', { id: '1', name: 'Test' }, validateOk);
      await Promise.resolve();
      const cb = vi.fn();
      subscribe('locations', cb);
      remove('locations', '1');
      await Promise.resolve();
      expect(cb).toHaveBeenCalledTimes(1);
      expect(cb).toHaveBeenCalledWith([]);
    });

    it('unsubscribe stops notifications', async () => {
      const cb = vi.fn();
      const unsub = subscribe('locations', cb);
      unsub();
      add('locations', { id: '1', name: 'Test' }, validateOk);
      await Promise.resolve();
      expect(cb).not.toHaveBeenCalled();
    });
  });

  describe('active farm', () => {
    it('getActiveFarmId returns null when no prefs', () => {
      expect(getActiveFarmId()).toBeNull();
    });

    it('setActiveFarm persists and getActiveFarmId returns it', () => {
      add('userPreferences', {
        id: 'p1', operationId: 'op1', userId: 'u1',
        homeViewMode: 'groups', defaultViewMode: 'detail',
        statPeriodDays: 14, activeFarmId: null,
        fieldModeQuickActions: null,
      }, validateOk);
      add('farms', { id: 'f1', name: 'Farm 1' }, validateOk);
      setActiveFarm('f1');
      expect(getActiveFarmId()).toBe('f1');
    });

    it('setActiveFarm(null) sets All farms mode', () => {
      add('userPreferences', {
        id: 'p1', operationId: 'op1', userId: 'u1',
        homeViewMode: 'groups', defaultViewMode: 'detail',
        statPeriodDays: 14, activeFarmId: 'f1',
        fieldModeQuickActions: null,
      }, validateOk);
      setActiveFarm(null);
      expect(getActiveFarmId()).toBeNull();
    });

    it('setActiveFarm falls back to first farm if id not found', () => {
      add('userPreferences', {
        id: 'p1', operationId: 'op1', userId: 'u1',
        homeViewMode: 'groups', defaultViewMode: 'detail',
        statPeriodDays: 14, activeFarmId: null,
        fieldModeQuickActions: null,
      }, validateOk);
      add('farms', { id: 'f1', name: 'Farm 1' }, validateOk);
      setActiveFarm('nonexistent');
      expect(getActiveFarmId()).toBe('f1');
    });

    it('getVisibleEvents filters by active farm', () => {
      add('userPreferences', {
        id: 'p1', operationId: 'op1', userId: 'u1',
        homeViewMode: 'groups', defaultViewMode: 'detail',
        statPeriodDays: 14, activeFarmId: null,
        fieldModeQuickActions: null,
      }, validateOk);
      add('events', { id: 'e1', farmId: 'f1', operationId: 'op1', dateIn: '2024-01-01' }, validateOk);
      add('events', { id: 'e2', farmId: 'f2', operationId: 'op1', dateIn: '2024-01-01' }, validateOk);

      // All farms mode
      expect(getVisibleEvents()).toHaveLength(2);

      // Set specific farm
      add('farms', { id: 'f1', name: 'Farm 1' }, validateOk);
      setActiveFarm('f1');
      expect(getVisibleEvents()).toHaveLength(1);
      expect(getVisibleEvents()[0].id).toBe('e1');
    });
  });

  describe('mergeRemote', () => {
    it('adds new records from remote', () => {
      const result = mergeRemote('locations', [
        { id: 'r1', name: 'Remote Paddock', updatedAt: '2026-04-12T10:00:00Z' },
      ]);
      expect(result).toEqual({ added: 1, updated: 0 });
      expect(getAll('locations')).toHaveLength(1);
      expect(getById('locations', 'r1').name).toBe('Remote Paddock');
    });

    it('updates existing record when remote is newer', () => {
      add('locations', { id: 'x1', name: 'Old', updatedAt: '2026-04-12T08:00:00Z' }, validateOk);
      const result = mergeRemote('locations', [
        { id: 'x1', name: 'Updated', updatedAt: '2026-04-12T10:00:00Z' },
      ]);
      expect(result).toEqual({ added: 0, updated: 1 });
      expect(getById('locations', 'x1').name).toBe('Updated');
    });

    it('keeps local record when local is newer', () => {
      add('locations', { id: 'x2', name: 'Local Newer', updatedAt: '2026-04-12T12:00:00Z' }, validateOk);
      const result = mergeRemote('locations', [
        { id: 'x2', name: 'Remote Older', updatedAt: '2026-04-12T08:00:00Z' },
      ]);
      expect(result).toEqual({ added: 0, updated: 0 });
      expect(getById('locations', 'x2').name).toBe('Local Newer');
    });

    it('notifies subscribers on merge', async () => {
      // OI-0151: notify drains on the next microtask outside an explicit batch.
      const cb = vi.fn();
      subscribe('locations', cb);
      mergeRemote('locations', [
        { id: 'n1', name: 'New', updatedAt: '2026-04-12T10:00:00Z' },
      ]);
      await Promise.resolve();
      expect(cb).toHaveBeenCalledTimes(1);
    });

    it('does not notify when nothing changed', async () => {
      const cb = vi.fn();
      subscribe('locations', cb);
      mergeRemote('locations', []);
      await Promise.resolve();
      expect(cb).not.toHaveBeenCalled();
    });
  });
});
