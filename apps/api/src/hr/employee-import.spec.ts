import { readEmployees } from './employee-import.js';

describe('reading an employee file', () => {
  it('reads people with their manager, dates and private details', () => {
    const { rows, problems } = readEmployees('\uFEFFName,Work email,Job title,Manager,Type,Joined on,PAN,Bank account\nPriya Rao,PRIYA@Example.com,Engineer,boss@example.com,Fixed term,2026-04-01,abcde1234f,12 3456-7890\nBoss,boss@example.com,,,,,,\n');
    expect(problems).toEqual([]);
    expect(rows[0]).toMatchObject({ line: 2, workEmail: 'priya@example.com', manager: 'boss@example.com', type: 'fixed_term', joinedOn: '2026-04-01', details: { pan: 'ABCDE1234F', bankAccount: '1234567890' } });
    expect(rows[1]).toMatchObject({ type: 'permanent', manager: null, joinedOn: null, details: {} });
  });

  it('lists everything wrong, and never repeats a private value', () => {
    const { rows, problems } = readEmployees('name,work_email,joined_on,pan,uan\nA One,same@example.com,01/04/2026,SECRETPAN,99\nB Two,same@example.com,,,\n');
    expect(rows).toEqual([]);
    expect(problems.map((p) => p.message)).toEqual(['joined_on should look like 2026-04-30', 'PAN should look like ABCDE1234F', 'UAN should be 12 digits', 'Same work email as line 2']);
    expect(JSON.stringify(problems)).not.toContain('SECRETPAN');
  });

  it('refuses columns it doesn’t know, Aadhaar among them', () => {
    expect(readEmployees('name,aadhaar\nA One,1\n').problems[0].message).toMatch(/^Unknown column aadhaar/);
    expect(readEmployees('email\na@example.com\n').problems[0].message).toMatch(/needs a name/);
  });
});
