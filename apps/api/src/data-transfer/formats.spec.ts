import {
  cellText,
  toCsv,
  toJson,
  toXml,
  type ExportColumn,
} from './formats.js';

const columns: ExportColumn[] = [
  { key: 'number', label: 'Number' },
  { key: 'title', label: 'Title' },
  { key: 'roles', label: 'Roles' },
  { key: 'created_at', label: 'Created' },
];
const meta = {
  table: 'incidents',
  instance: 'test',
  exportedAt: new Date('2026-12-17T10:00:00Z'),
};

describe('export formats', () => {
  it('write cells as text', () => {
    expect(cellText(new Date('2026-01-02T03:04:05Z'))).toBe(
      '2026-01-02T03:04:05.000Z',
    );
    expect(cellText(['agent', 'admin'])).toBe('agent; admin');
    expect(cellText(null)).toBe('');
    expect(cellText(false)).toBe('false');
  });

  it('write CSV that Excel reads as UTF-8 and quotes what needs it', () => {
    const csv = toCsv(columns, [
      {
        number: 'INC0001001',
        title: 'VPN "drops", again\nand again',
        roles: ['agent'],
        created_at: null,
      },
    ]);
    expect(csv.startsWith('\uFEFFNumber,Title,Roles,Created\r\n')).toBe(true);
    expect(csv).toContain(
      'INC0001001,"VPN ""drops"", again\nand again",agent,\r\n',
    );
  });

  it('keep spreadsheets from running a cell as a formula', () => {
    const csv = toCsv(
      [{ key: 'title', label: 'Title' }],
      [
        { title: '=HYPERLINK("http://evil")' },
        { title: '+1' },
        { title: '-2' },
        { title: '@SUM(A1)' },
        { title: 'fine' },
      ],
    );
    expect(csv.split('\r\n').slice(1, 6)).toEqual([
      `"'=HYPERLINK(""http://evil"")"`,
      "'+1",
      "'-2",
      "'@SUM(A1)",
      'fine',
    ]);
  });

  it('write XML with escaped text, lists as items and no characters XML forbids', () => {
    const xml = toXml(
      columns,
      [
        {
          number: 'INC0001001',
          title: 'a < b & "c"\u0007',
          roles: ['agent', 'admin'],
          created_at: '',
        },
      ],
      meta,
    );
    expect(xml).toContain(
      '<flowdesk table="incidents" instance="test" exported="2026-12-17T10:00:00.000Z" rows="1">',
    );
    expect(xml).toContain('<title>a &lt; b &amp; &quot;c&quot;</title>');
    expect(xml).toContain(
      '<roles><item>agent</item><item>admin</item></roles>',
    );
    expect(xml).toContain('<created_at/>');
  });

  it('write JSON with the columns and one object per row', () => {
    const json = JSON.parse(
      toJson(
        columns,
        [
          {
            number: 'INC0001001',
            title: 'x',
            roles: ['agent'],
            created_at: new Date('2026-01-01T00:00:00Z'),
          },
        ],
        meta,
      ),
    );
    expect(json.columns).toHaveLength(4);
    expect(json.rows[0]).toEqual({
      number: 'INC0001001',
      title: 'x',
      roles: ['agent'],
      created_at: '2026-01-01T00:00:00.000Z',
    });
  });
});
