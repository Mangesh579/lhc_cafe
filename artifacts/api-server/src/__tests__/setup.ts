// Test servers keep idle connections open. Node closes one after 5 idle seconds; on a loaded machine the test's own fetch
// can pick that connection up at the same moment and fail with ECONNRESET. Tests only: the real server is not changed.
import http from "node:http";

const listen = http.Server.prototype.listen;
http.Server.prototype.listen = function (this: http.Server, ...args: any[]) {
  this.keepAliveTimeout = 0;
  return (listen as any).apply(this, args);
} as typeof listen;
