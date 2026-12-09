Vendored copy of bpe-rs 0.1.1 (MIT, https://github.com/Swiftshine/bpe-rs).
Local change: encoder BLOCKSIZE reduced to 0xFFFF so block lengths fit the
two-byte size field; upstream output corrupted large low-entropy blocks.
