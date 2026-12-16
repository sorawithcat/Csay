const headerEnd = '\r\n\r\n';
const headerLimit = 8192;
const bodyLimit = 16 * 1024 * 1024;

// 大纲未变时复用 UTF-8 结果。每次仍独立编码请求 ID 和消息长度。
class PreparedResult {
  constructor(result) {
    this.tail = Buffer.from(JSON.stringify(result) + '}');
  }
}

function sendMessage(stream, message) {
  if (message.result instanceof PreparedResult) {
    const prefix = `{"jsonrpc":"2.0","id":${JSON.stringify(message.id)},"result":`;
    const tail = message.result.tail;
    const header = Buffer.from(`Content-Length: ${Buffer.byteLength(prefix) + tail.length}\r\n\r\n${prefix}`);
    stream.cork();
    try {
      stream.write(header);
      stream.write(tail);
    } finally {
      stream.uncork();
    }
    return;
  }
  const body = JSON.stringify({ jsonrpc: '2.0', ...message });
  stream.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`, 'utf8');
}

function readMessages(stream, receive) {
  let headerScratch;
  let headerBytes = 0;
  let size = null;
  let body;
  let bodyBytes = 0;
  stream.on('data', (chunk) => {
    let offset = 0;
    while (offset < chunk.length) {
      if (size === null) {
        let header = chunk.subarray(offset, offset + headerLimit + headerEnd.length - headerBytes);
        if (headerBytes) {
          header.copy(headerScratch, headerBytes);
          header = headerScratch.subarray(0, headerBytes + header.length);
        }
        const separator = header.indexOf(headerEnd, Math.max(0, headerBytes - headerEnd.length + 1));
        if (separator < 0) {
          if (header.length > headerLimit) return stream.destroy(new Error('语言服务消息头过长'));
          if (!headerBytes) {
            headerScratch ??= Buffer.allocUnsafe(headerLimit + headerEnd.length);
            header.copy(headerScratch);
          }
          headerBytes = header.length;
          return;
        }
        const match = /^Content-Length:\s*(\d+)\s*$/im.exec(header.toString('ascii', 0, separator));
        size = Number(match?.[1]);
        if (!match || size > bodyLimit) return stream.destroy(new Error('语言服务消息长度无效'));
        offset += separator + headerEnd.length - headerBytes;
        headerBytes = 0;
        if (offset === chunk.length && size !== 0) return;
      }

      const count = Math.min(size - bodyBytes, chunk.length - offset);
      let data;
      if (!body && count === size) {
        data = chunk.toString('utf8', offset, offset + count);
      } else {
        // 跨块消息按声明长度分配一次，每个字节只复制一次。
        body ??= Buffer.allocUnsafe(size);
        chunk.copy(body, bodyBytes, offset, offset + count);
        bodyBytes += count;
        if (bodyBytes < size) return;
        data = body.toString('utf8');
        body = undefined;
        bodyBytes = 0;
      }
      offset += count;
      size = null;
      try { receive(JSON.parse(data)); }
      catch (error) { stream.destroy(error); return; }
    }
  });
}

module.exports = { sendMessage, readMessages, prepareResult: result => new PreparedResult(result) };
