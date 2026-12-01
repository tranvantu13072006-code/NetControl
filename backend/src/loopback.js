export const isLoopbackAddress = value => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(value);
export const isLoopbackBind = value => value === 'localhost' || isLoopbackAddress(value);

function isLoopbackHost(value) {
  return typeof value === 'string' && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(value);
}

export function isLoopbackRequest(request) {
  const { host, origin, forwarded, 'x-forwarded-for': forwardedFor, 'x-forwarded-host': forwardedHost } = request.headers;
  return isLoopbackAddress(request.socket.remoteAddress) && isLoopbackAddress(request.socket.localAddress) &&
    isLoopbackHost(host) && (origin === undefined || (/^https?:\/\//.test(origin) && isLoopbackHost(origin.replace(/^https?:\/\//, '')))) &&
    forwarded === undefined && forwardedFor === undefined && forwardedHost === undefined;
}
