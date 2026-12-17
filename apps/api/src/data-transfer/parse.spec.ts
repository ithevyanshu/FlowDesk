import { toCsv, toXml } from './formats.js';
import { ParseError, parseSheet } from './parse.js';

describe('import parsing', () => {
  it('read CSV by header, undoing the export’s formula guard', () => {
    const csv = toCsv(
      [
        { key: 'number', label: 'Number' },
        { key: 'title', label: 'Title' },
      ],
      [
        { number: 'INC1', title: '=1+1' },
        { number: 'INC2', title: 'a, "b"' },
      ],
    );
    expect(parseSheet('csv', csv)).toEqual({
      headers: ['Number', 'Title'],
      rows: [
        { Number: 'INC1', Title: '=1+1' },
        { Number: 'INC2', Title: 'a, "b"' },
      ],
    });
  });

  it('refuse CSV without proper headers', () => {
    expect(() => parseSheet('csv', 'Name,,Email\na,b,c')).toThrow(ParseError);
    expect(() => parseSheet('csv', 'Name,name\na,b')).toThrow('same name');
    expect(() => parseSheet('csv', 'Name\n')).toThrow('no rows');
  });

  it('read XML written by our export, lists included', () => {
    const xml = toXml(
      [
        { key: 'name', label: 'Name' },
        { key: 'members', label: 'Members' },
        { key: 'note', label: 'Note' },
      ],
      [{ name: 'Net & Wi-Fi', members: ['a@x.com', 'b@x.com'], note: '' }],
      { table: 'groups', instance: 'x', exportedAt: new Date() },
    );
    expect(parseSheet('xml', xml)).toEqual({
      headers: ['name', 'members', 'note'],
      rows: [{ name: 'Net & Wi-Fi', members: 'a@x.com; b@x.com', note: '' }],
    });
  });

  it('read other systems’ XML: CDATA, character references, attributes ignored, missing fields empty', () => {
    const xml = `<?xml version="1.0"?><!-- export --><xml><incident sys_id="1"><title><![CDATA[Printer <jam>]]></title><priority>2</priority></incident><incident><title>Caf&#233; Wi&#x2011;Fi</title></incident></xml>`;
    expect(parseSheet('xml', xml)).toEqual({
      headers: ['title', 'priority'],
      rows: [
        { title: 'Printer <jam>', priority: '2' },
        { title: 'Café Wi‑Fi', priority: '' },
      ],
    });
  });

  it('refuse XML attacks and broken files', () => {
    expect(() =>
      parseSheet(
        'xml',
        '<!DOCTYPE x [<!ENTITY a "aaaa">]><x><r><t>&a;</t></r></x>',
      ),
    ).toThrow('DOCTYPE');
    expect(() => parseSheet('xml', '<x><r><t>&bogus;</t></r></x>')).toThrow(
      'Unknown entity',
    );
    expect(() => parseSheet('xml', '<x><r><t>a</r></x>')).toThrow('Mismatched');
    expect(() => parseSheet('xml', '<x><r><t>a</t></r>')).toThrow('left open');
    expect(() => parseSheet('xml', '<x/><y/>')).toThrow(ParseError);
    expect(() =>
      parseSheet(
        'xml',
        '<a><b><c><d><e><f><g><h>deep</h></g></f></e></d></c></b></a>',
      ),
    ).toThrow('deeply');
  });

  it('cap the size of one import', () => {
    expect(() => parseSheet('csv', `T\n${'x\n'.repeat(2001)}`)).toThrow(
      'up to 2000',
    );
  });
});
