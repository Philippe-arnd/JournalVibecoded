import { describe, it, expect } from 'vitest';
import { ZipWriter } from '../archive/zip';
import { htmlToMarkdown } from '../archive/markdown';
import { openZip, readZipFile } from '../../../client/src/utils/zip.js';

async function write(files: [string, Buffer, boolean?][], zip64From?: number) {
    const chunks: Buffer[] = [];
    const zip = new ZipWriter(async (c) => { chunks.push(c); }, new Date(), zip64From);
    for (const [name, data, compress] of files) await zip.add(name, data, { compress });
    await zip.end();
    return new Blob(chunks as any);
}

describe('zip', () => {
    const files: [string, Buffer, boolean?][] = [
        ['é.txt', Buffer.from('bonjour '.repeat(1000)), true], ['a/b.bin', Buffer.from([1, 2, 3])], ['empty', Buffer.alloc(0), true],
    ];

    it.each([['32-bit', undefined], ['64-bit, for archives over 4 GB', 1]])('reads back what it wrote (%s)', async (_name, zip64From) => {
        const blob = await write(files, zip64From);
        const list = await openZip(blob);
        expect([...list.keys()]).toEqual(files.map(([name]) => name));
        for (const [name, data] of files) expect(Buffer.from(await readZipFile(blob, list.get(name)!, 1e6))).toEqual(data);
    });

    it('lists more than 65535 files', async () => {
        const many = Array.from({ length: 65_600 }, (_, i): [string, Buffer] => [`f${i}`, Buffer.alloc(0)]);
        expect((await openZip(await write(many))).size).toBe(65_600);
    });

    it('never unpacks more than the declared size, nor than the limit', async () => {
        const blob = await write([['bomb', Buffer.alloc(5_000_000), true]]);
        const file = (await openZip(blob)).get('bomb')!;
        await expect(readZipFile(blob, file, 1_000_000)).rejects.toThrow('too large');
        await expect(readZipFile(blob, { ...file, size: 1000 }, 1_000_000)).rejects.toThrow('damaged');
    });
});

describe('htmlToMarkdown', () => {
    it.each([
        ['plain', 'plain'],
        ['<div>one</div><div><br></div><div>two</div>', 'one\n\ntwo'],
        ['a<br>b &lt;tag&gt; &#233;&nbsp;1 < 2', 'a\nb <tag> é 1 < 2'],
        ['<ol><li>x</li><li>y<ul><li>z</li></ul></li></ol>after', '1. x\n2. y\n  - z\n\nafter'],
        ['<script>x</script><i>so</i><b></b>', 'x*so*'],
    ])('%s', (html, markdown) => expect(htmlToMarkdown(html)).toBe(markdown));
});
