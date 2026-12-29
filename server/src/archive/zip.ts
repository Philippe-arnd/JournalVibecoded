// Writes a ZIP archive as a stream: each file goes out as soon as it is added, and only its name,
// size and checksum stay in memory. The list of files comes last, so a ZIP cut short (a deploy, a
// lost connection) has none and no tool takes it for a complete one.
import { crc32, deflateRaw } from "zlib";
import { promisify } from "util";

const deflate = promisify(deflateRaw);
const MAX32 = 0xffffffff;
const MAX16 = 0xffff;
const UTF8_NAMES = 0x800;

type Entry = { name: Buffer; method: number; crc: number; packed: number; size: number; offset: number };

export class ZipWriter {
    private entries: Entry[] = [];
    private offset = 0;
    private readonly time: number;
    private readonly date: number;

    /** `zip64From`: offset from which the 64-bit fields are used (tests lower it). */
    constructor(
        private readonly write: (chunk: Buffer) => Promise<void>,
        now = new Date(),
        private readonly zip64From = MAX32,
    ) {
        this.time = (now.getUTCHours() << 11) | (now.getUTCMinutes() << 5) | (now.getUTCSeconds() >> 1);
        this.date = ((now.getUTCFullYear() - 1980) << 9) | ((now.getUTCMonth() + 1) << 5) | now.getUTCDate();
    }

    private async out(chunk: Buffer) {
        this.offset += chunk.length;
        await this.write(chunk);
    }

    // The fields shared by a file's own header and its line in the final list.
    private common(e: Entry): Buffer {
        const b = Buffer.alloc(22);
        b.writeUInt16LE(UTF8_NAMES, 0);
        b.writeUInt16LE(e.method, 2);
        b.writeUInt16LE(this.time, 4);
        b.writeUInt16LE(this.date, 6);
        b.writeUInt32LE(e.crc, 8);
        b.writeUInt32LE(e.packed, 12);
        b.writeUInt32LE(e.size, 16);
        b.writeUInt16LE(e.name.length, 20);
        return b;
    }

    /** `compress`: for text. Recordings are compressed already. */
    async add(name: string, data: Buffer, { compress = false } = {}) {
        const body = compress ? await deflate(data) : data;
        const e: Entry = {
            name: Buffer.from(name, "utf8"), method: compress ? 8 : 0, crc: crc32(data),
            packed: body.length, size: data.length, offset: this.offset,
        };
        this.entries.push(e);
        const head = Buffer.alloc(6);
        head.writeUInt32LE(0x04034b50, 0);
        head.writeUInt16LE(20, 4);
        await this.out(Buffer.concat([head, this.common(e), Buffer.alloc(2), e.name]));
        await this.out(body);
    }

    async end() {
        const start = this.offset;
        for (const e of this.entries) {
            const big = e.offset >= this.zip64From;
            const head = Buffer.alloc(8);
            head.writeUInt32LE(0x02014b50, 0);
            head.writeUInt16LE(45, 4);
            head.writeUInt16LE(big ? 45 : 20, 6);
            const tail = Buffer.alloc(16); // extra length, comment, disk, attributes, offset
            tail.writeUInt16LE(big ? 12 : 0, 0);
            tail.writeUInt32LE(big ? MAX32 : e.offset, 12);
            const extra = Buffer.alloc(big ? 12 : 0);
            if (big) {
                extra.writeUInt16LE(1, 0);
                extra.writeUInt16LE(8, 2);
                extra.writeBigUInt64LE(BigInt(e.offset), 4);
            }
            await this.out(Buffer.concat([head, this.common(e), tail, e.name, extra]));
        }
        const size = this.offset - start;
        const count = this.entries.length;
        const big = count >= MAX16 || this.offset >= this.zip64From;
        if (big) {
            const at = this.offset;
            const end64 = Buffer.alloc(76);
            end64.writeUInt32LE(0x06064b50, 0);
            end64.writeBigUInt64LE(44n, 4);
            end64.writeUInt16LE(45, 12);
            end64.writeUInt16LE(45, 14);
            end64.writeBigUInt64LE(BigInt(count), 24);
            end64.writeBigUInt64LE(BigInt(count), 32);
            end64.writeBigUInt64LE(BigInt(size), 40);
            end64.writeBigUInt64LE(BigInt(start), 48);
            end64.writeUInt32LE(0x07064b50, 56); // where the record above is
            end64.writeBigUInt64LE(BigInt(at), 64);
            end64.writeUInt32LE(1, 72);
            await this.out(end64);
        }
        const end = Buffer.alloc(22);
        end.writeUInt32LE(0x06054b50, 0);
        end.writeUInt16LE(big ? MAX16 : count, 8);
        end.writeUInt16LE(big ? MAX16 : count, 10);
        end.writeUInt32LE(big ? MAX32 : size, 12);
        end.writeUInt32LE(big ? MAX32 : start, 16);
        await this.out(end);
    }
}
