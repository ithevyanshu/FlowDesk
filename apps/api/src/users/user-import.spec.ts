import { parseCsv, readImport, temporaryPassword } from './user-import.js';

const GROUPS = ['Service Desk', 'Network Team'];

describe('user import', () => {
  it('reads quoted fields, doubled quotes, line breaks and an Excel byte-order mark', () => {
    expect(parseCsv('\uFEFFname,email\r\n"Rao, Priya",priya@x.io\n\n"Say ""hi""",a@x.io\n"Two\nlines",b@x.io')).toEqual([
      ['name', 'email'],
      ['Rao, Priya', 'priya@x.io'],
      ['Say "hi"', 'a@x.io'],
      ['Two\nlines', 'b@x.io'],
    ]);
  });

  it('takes columns in any order and case, defaults to requester, and matches groups by name', () => {
    const { rows, problems } = readImport('Email,Group,Name,Roles\nRavi@X.io , network team,Ravi K,agent;approver\nmeera@x.io,,Meera,', GROUPS);
    expect(problems).toEqual([]);
    expect(rows).toEqual([
      { line: 2, name: 'Ravi K', email: 'ravi@x.io', roles: ['agent', 'approver'], group: 'Network Team' },
      { line: 3, name: 'Meera', email: 'meera@x.io', roles: ['requester'], group: null },
    ]);
  });

  it('reports every problem with its line, so the file is fixed once', () => {
    const csv = [
      'name,email,roles,group',
      ',nobody@x.io,,',
      'Bad Email,not-an-email,,',
      'Dup,dup@x.io,,',
      'Dup Again,DUP@x.io,,',
      'Boss,boss@x.io,owner,',
      'Lost,lost@x.io,agent,Moon Base',
      'Req,req@x.io,requester,Service Desk',
    ].join('\n');
    expect(readImport(csv, GROUPS).problems).toEqual([
      { line: 2, email: 'nobody@x.io', message: 'Name is missing' },
      { line: 3, email: 'not-an-email', message: 'Email is not valid' },
      { line: 5, email: 'DUP@x.io', message: 'Same email as line 4' },
      { line: 6, email: 'boss@x.io', message: 'Unknown role owner: use requester, agent, approver, manager, admin, list_editor, sales, sales_manager, viewer, problem_manager, change_manager, asset_manager, knowledge_editor, desk_setup, people_admin' },
      { line: 7, email: 'lost@x.io', message: 'No group called Moon Base' },
      { line: 8, email: 'req@x.io', message: 'Only agents, managers, admins and problem, change or asset managers join a group' },
    ]);
  });

  it('needs a name and an email column', () => {
    expect(readImport('full name,mail\nA,a@x.io', GROUPS).problems).toEqual([{ line: 1, message: 'The header needs name and email columns' }]);
    expect(readImport('', GROUPS).problems).toEqual([{ line: 1, message: 'The file is empty' }]);
  });

  it('makes long, unambiguous temporary passwords', () => {
    const p = temporaryPassword();
    expect(p).toMatch(/^[a-zA-Z2-9]{4}(-[a-zA-Z2-9]{4}){3}$/);
    expect(p).not.toMatch(/[01lIoO]/);
    expect(temporaryPassword()).not.toBe(p);
  });
});
