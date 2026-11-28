import { describe, it, expect } from 'vitest';
import { asUrl, googleUrl, linksIn } from '../../utils/web.js';

describe('asUrl', () => {
  it('keeps text that already has a scheme', () => {
    expect(asUrl('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(asUrl('chrome://settings')).toBe('chrome://settings');
    expect(asUrl('file:///C:/x.txt')).toBe('file:///C:/x.txt');
  });
  it('localhost and IP addresses open over http', () => {
    expect(asUrl('localhost')).toBe('http://localhost');
    expect(asUrl('localhost:3000/app')).toBe('http://localhost:3000/app');
    expect(asUrl('192.168.0.1')).toBe('http://192.168.0.1');
    expect(asUrl('10.0.0.2:8080/x')).toBe('http://10.0.0.2:8080/x');
  });
  it('a domain name opens over https, with its port, path, query or fragment', () => {
    expect(asUrl('example.com')).toBe('https://example.com');
    expect(asUrl('sub.example.co.uk/path')).toBe('https://sub.example.co.uk/path');
    expect(asUrl('example.com:8443?q=1')).toBe('https://example.com:8443?q=1');
    expect(asUrl('my-site.dev#top')).toBe('https://my-site.dev#top');
  });
  it('anything else is not an address', () => {
    for (const input of ['', null, undefined, 'hello', 'how to cook rice', 'example .com', 'node.js tutorial', 'v1.2', 'a.b1']) {
      expect(asUrl(input), String(input)).toBeNull();
    }
  });
});

describe('googleUrl', () => {
  it('searches Google for the text, encoded', () => {
    expect(googleUrl('cats & dogs')).toBe('https://www.google.com/search?q=cats%20%26%20dogs');
    expect(googleUrl('пример')).toBe('https://www.google.com/search?q=%D0%BF%D1%80%D0%B8%D0%BC%D0%B5%D1%80');
  });
});

describe('linksIn (Open links…)', () => {
  it('finds the addresses with a scheme anywhere in a text, without what is around them', () => {
    const text = 'Read (see https://a.example.com/x_(y)). And [docs](https://docs.dev/page?x=1#top), <https://b.example/>, "https://c.example/q?a=1&b=2"\n'
      + '**https://bold.example/** url:https://glued.example/a, file:///C:/notes.txt and a lone https://';
    expect(linksIn(text)).toEqual(['https://a.example.com/x_(y)', 'https://docs.dev/page?x=1#top', 'https://b.example/', 'https://c.example/q?a=1&b=2',
      'https://bold.example/', 'https://glued.example/a', 'file:///C:/notes.txt']);
  });
  it('one per line, or separated by spaces, commas or semicolons', () => {
    expect(linksIn('https://one.example/\r\nhttps://two.example/  https://three.example/,https://four.example/;https://five.example/|https://six.example/'))
      .toEqual(['https://one.example/', 'https://two.example/', 'https://three.example/', 'https://four.example/', 'https://five.example/', 'https://six.example/']);
    // (an address inside one stays part of it)
    expect(linksIn('https://web.archive.org/web/2024/https://example.com/ https://go.example/out?url=https://example.org/x'))
      .toEqual(['https://web.archive.org/web/2024/https://example.com/', 'https://go.example/out?url=https://example.org/x']);
  });
  it('takes addresses written without a scheme when they are meant as ones', () => {
    expect(linksIn('github.com/user/repo, www.example.org and example.com. Also localhost:3000/app, 192.168.0.1 and docs.python.org?q=x'))
      .toEqual(['https://github.com/user/repo', 'https://www.example.org/', 'https://example.com/', 'http://localhost:3000/app', 'http://192.168.0.1/', 'https://docs.python.org/?q=x']);
  });
  it('not words that only look like one: file names, abbreviations, versions, mail addresses, other schemes', () => {
    expect(linksIn('index.html README.md Node.js e.g. i.e. v1.2.3 me@mail.com localhost chrome://settings ftp://x.example/ mailto:me@mail.com')).toEqual([]);
    for (const nothing of ['', null, undefined, 'just words, no links']) expect(linksIn(nothing)).toEqual([]);
  });
  it('each page once, in the order they come (an address written twice, or once with a scheme and once without)', () => {
    expect(linksIn('https://a.example https://b.example/ https://A.EXAMPLE/ a.example b.example/ https://a.example/#top'))
      .toEqual(['https://a.example/', 'https://b.example/', 'https://a.example/#top']);
  });
  it('typographic quotes, guillemets and the ellipsis around an address are not part of it, in any language', () => {
    expect(linksIn('See “https://example.com/page”.')).toEqual(['https://example.com/page']);
    expect(linksIn('«https://example.com/a» et ‹https://example.com/b›')).toEqual(['https://example.com/a', 'https://example.com/b']);
    expect(linksIn('‘https://example.com/c’, „https://example.com/d“ and ‚https://example.com/e‘')).toEqual(['https://example.com/c', 'https://example.com/d', 'https://example.com/e']);
    expect(linksIn('「https://example.com/f」『https://example.com/g』')).toEqual(['https://example.com/f', 'https://example.com/g']);
    expect(linksIn('More at https://example.com/a… and https://example.com/b...')).toEqual(['https://example.com/a', 'https://example.com/b']);
    // (without a scheme too: they used to be dropped)
    expect(linksIn('Try “example.com” or «github.com/user/repo».')).toEqual(['https://example.com/', 'https://github.com/user/repo']);
  });
  it('the commas and stops of Arabic and East Asian sentences end an address; the Arabic comma separates a list', () => {
    expect(linksIn('https://example.com/page، example.org…')).toEqual(['https://example.com/page', 'https://example.org/']);
    expect(linksIn('https://one.example/،https://two.example/؛ https://three.example/؟')).toEqual(['https://one.example/', 'https://two.example/', 'https://three.example/']);
    expect(linksIn('请看https://example.com/a。还有https://example.com/b，以及https://example.com/c、谢谢！')).toEqual(['https://example.com/a', 'https://example.com/b', 'https://example.com/c']);
    expect(linksIn('https://zh.wikipedia.org/wiki/北京')).toEqual(['https://zh.wikipedia.org/wiki/%E5%8C%97%E4%BA%AC']); // (other letters stay)
  });
  it('an apostrophe inside an address is part of it; quotes round it, and one after its host, are not', () => {
    expect(linksIn('https://en.wikipedia.org/wiki/Schindler\'s_List')).toEqual(['https://en.wikipedia.org/wiki/Schindler\'s_List']);
    expect(linksIn('Open \'https://example.com/a\'. Or https://example.com\'s home page')).toEqual(['https://example.com/a', 'https://example.com/']);
    expect(linksIn('[\'https://one.example/\', \'https://two.example/\'] [\'https://three.example/\',\'https://four.example/\']'))
      .toEqual(['https://one.example/', 'https://two.example/', 'https://three.example/', 'https://four.example/']);
    expect(linksIn('voir l\'exemple.fr/page')).toEqual(['https://exemple.fr/page']); // (a word without a scheme ends at one: French "l’…")
  });
  it('file names that end like a domain are not sites: main.rs, libc.so', () => {
    expect(linksIn('see main.rs and lib.rs, then libc.so')).toEqual([]);
    expect(linksIn('crates.io/crates/serde and https://docs.rs/serde')).toEqual(['https://crates.io/crates/serde', 'https://docs.rs/serde']); // (with a path or a scheme, still)
  });
  it('files: false leaves out the file: addresses (a browser that won’t open them)', () => {
    const text = 'file:///C:/notes.txt https://one.example/ file:///home/me/a.pdf';
    expect(linksIn(text)).toEqual(['file:///C:/notes.txt', 'https://one.example/', 'file:///home/me/a.pdf']);
    expect(linksIn(text, { files: false })).toEqual(['https://one.example/']);
  });
});
