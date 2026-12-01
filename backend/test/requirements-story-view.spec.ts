import { isDeveloperRole, resolveStoryViewProjectIds, storyProgress, storySentence, storyViewOn } from '../src/requirements/story-view';

// [CC-022] pure rules of the developer story view.
describe('story view rules', () => {
  it('switch: Requirements on AND project listed', () => {
    expect(storyViewOn(true, [6], 6)).toBe(true);
    expect(storyViewOn(false, [6], 6)).toBe(false);
    expect(storyViewOn(true, [], 6)).toBe(false);
    expect(storyViewOn(true, null, 6)).toBe(false);
    expect(resolveStoryViewProjectIds(['6', 6, -1, 'x', 2.5])).toEqual([6]);
    expect(resolveStoryViewProjectIds('nope')).toEqual([]);
  });

  it('developer roles', () => {
    expect(['developer', 'designer', 'devops'].every(isDeveloperRole)).toBe(true);
    expect(['qa', 'program_manager', 'ba', 'admin'].some(isDeveloperRole)).toBe(false);
  });

  it('progress text', () => {
    expect(storyProgress([])).toMatchObject({ total: 0, percent: 0, text: 'No acceptance criteria yet' });
    expect(storyProgress(['pass', 'pass', 'not_run'])).toMatchObject({ passed: 2, notTested: 1, percent: 67, text: '2 of 3 passed' });
    expect(storyProgress(['pass', 'fail'])).toMatchObject({ text: '1 of 2 passed, 1 failed' });
  });

  it('story sentence in plain English', () => {
    expect(storySentence({ asA: 'bank officer', iWant: 'to record a lien', soThat: 'it is tracked', title: 't' })).toBe('As a bank officer, I want to record a lien, so that it is tracked.');
    expect(storySentence({ asA: 'officer', iWant: 'to x', soThat: null, title: 't' })).toBe('As an officer, I want to x.');
    expect(storySentence({ asA: 'a surveyor', iWant: 'to see the owner.', soThat: null, title: 't' })).toBe('As a surveyor, I want to see the owner.');
    expect(storySentence({ asA: null, iWant: null, soThat: null, title: 'Just a title' })).toBe('Just a title');
  });
});
