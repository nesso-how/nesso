// Native counterpart of relay.ts, shipped as Contents/Helpers/bin/nesso-mcp. A bridge started
// from the app's main executable is registered by Launch Services as a running Nesso, which
// blocks Squirrel.Mac updates and captures Dock launches; this standalone executable is not.
// Usage: nesso-mcp SOCKET
//
// Nesso validates every message, so this relay only scans the top-level "id" and "method" to
// track pending requests, and compares ids as written. A misread line at worst adds an error
// for a request the client no longer awaits, and MCP clients ignore responses to unknown ids.
#define _POSIX_C_SOURCE 200809L

#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

#define REQUEST_LIMIT 1048576

static const char unreachable[] =
    "Nesso is not reachable. Open Nesso and start the MCP server in settings";
static const char oversized[] = "Request exceeds 1 MiB";

typedef struct {
  char *data;
  size_t length, capacity, scanned;
} buffer;

typedef struct {
  const char *start, *end;
} span;

static const char *address;
static int sock = -1;
static unsigned generation;
static int ended;
static buffer input, host, output;
static buffer *pending;
static size_t pending_count, pending_capacity;

static void *resize(void *data, size_t size) {
  void *next = realloc(data, size);
  if (!next) {
    perror("nesso-mcp");
    exit(1);
  }
  return next;
}

static void append(buffer *b, const void *data, size_t length) {
  if (!length) return;
  if (b->length + length > b->capacity) {
    size_t capacity = b->capacity ? b->capacity : 4096;
    while (capacity < b->length + length) capacity *= 2;
    b->data = resize(b->data, capacity);
    b->capacity = capacity;
  }
  memcpy(b->data + b->length, data, length);
  b->length += length;
}

static void append_text(buffer *b, const char *text) { append(b, text, strlen(text)); }

static int is_space(char c) { return c == ' ' || c == '\t' || c == '\n' || c == '\r'; }

static const char *skip_space(const char *p, const char *end) {
  while (p < end && is_space(*p)) p++;
  return p;
}

static const char *skip_string(const char *p, const char *end) {
  for (p++; p < end; p++) {
    if (*p == '"') return p + 1;
    if (*p == '\\' && p + 1 < end) p++;
  }
  return end;
}

// Skips one value without validating it, stopping at the end of the line.
static const char *skip_value(const char *p, const char *end) {
  size_t depth = 0;
  while (p < end) {
    char c = *p;
    if (c == '"') {
      p = skip_string(p, end);
    } else if (c == '{' || c == '[') {
      depth++;
      p++;
    } else if (c == '}' || c == ']') {
      if (!depth) return p;
      depth--;
      p++;
    } else {
      if (!depth && (c == ',' || is_space(c))) return p;
      p++;
      continue;
    }
    if (!depth) return p;
  }
  return end;
}

static int is_token(span value, const char *token) {
  size_t length = strlen(token);
  return value.start && (size_t)(value.end - value.start) == length &&
         !memcmp(value.start, token, length);
}

// Returns the last top-level member named by a key token, as JSON.parse keeps it, or an empty
// span if there is none or the value is not an object.
static span member(span object, const char *key) {
  span found = {NULL, NULL};
  const char *p = skip_space(object.start, object.end), *end = object.end;
  if (p >= end || *p++ != '{') return found;
  for (;;) {
    p = skip_space(p, end);
    if (p >= end || *p != '"') return found;
    span name = {p, skip_string(p, end)};
    p = skip_space(name.end, end);
    if (p >= end || *p != ':') return found;
    span value = {skip_space(p + 1, end), NULL};
    value.end = p = skip_value(value.start, end);
    if (value.end > value.start && is_token(name, key)) found = value;
    p = skip_space(p, end);
    if (p >= end || *p++ != ',') return found;
  }
}

// Accepts integers and strings without escapes, the ids clients use, which Nesso echoes
// unchanged and which are valid JSON in the errors the relay writes.
static int is_plain_id(span id) {
  const char *p = id.start, *end = id.end;
  if (*p == '"') {
    if (end - p < 2 || end[-1] != '"') return 0;
    for (p++; p < end - 1; p++)
      if (*p == '"' || *p == '\\' || (unsigned char)*p < 0x20) return 0;
    return 1;
  }
  if (p < end && *p == '-') p++;
  if (p == end || (*p == '0' && end - p > 1)) return 0;
  for (; p < end; p++)
    if (*p < '0' || *p > '9') return 0;
  return 1;
}

static buffer *find(span id) {
  for (size_t i = 0; i < pending_count; i++)
    if (pending[i].length == (size_t)(id.end - id.start) &&
        !memcmp(pending[i].data, id.start, pending[i].length))
      return &pending[i];
  return NULL;
}

static void track(span id) {
  if (find(id)) return;
  if (pending_count == pending_capacity) {
    pending_capacity = pending_capacity ? pending_capacity * 2 : 16;
    pending = resize(pending, pending_capacity * sizeof *pending);
  }
  buffer *entry = &pending[pending_count++];
  memset(entry, 0, sizeof *entry);
  append(entry, id.start, (size_t)(id.end - id.start));
}

static void forget(span id) {
  buffer *entry = find(id);
  if (!entry) return;
  free(entry->data);
  size_t index = (size_t)(entry - pending);
  memmove(entry, entry + 1, (pending_count - index - 1) * sizeof *pending);
  pending_count--;
}

static void emit(void) {
  const char *data = output.data;
  size_t length = output.length;
  while (length) {
    ssize_t written = write(STDOUT_FILENO, data, length);
    if (written < 0) {
      if (errno == EINTR) continue;
      exit(0);
    }
    data += written;
    length -= (size_t)written;
  }
}

static void emit_line(span line) {
  output.length = 0;
  append(&output, line.start, (size_t)(line.end - line.start));
  append_text(&output, "\n");
  emit();
}

static void fail(const char *id, size_t length, const char *text) {
  output.length = 0;
  append_text(&output, "{\"jsonrpc\":\"2.0\",\"id\":");
  append(&output, id, length);
  append_text(&output, ",\"error\":{\"code\":-32000,\"message\":\"");
  append_text(&output, text);
  append_text(&output, "\"}}\n");
  emit();
}

static int is_blank(span line) {
  for (const char *p = line.start; p < line.end; p++)
    if (!*p || !strchr(" \t\n\v\f\r", *p)) return 0;
  return 1;
}

static void each_line(buffer *b, void (*each)(span)) {
  size_t start = 0;
  char *newline;
  while ((newline = memchr(b->data + b->scanned, '\n', b->length - b->scanned))) {
    span line = {b->data + start, newline};
    if (!is_blank(line)) each(line);
    start = b->scanned = (size_t)(newline - b->data) + 1;
  }
  memmove(b->data, b->data + start, b->length - start);
  b->length -= start;
  b->scanned = b->length;
}

static void from_host(span line) {
  span id = member(line, "\"id\"");
  if (id.start && !member(line, "\"method\"").start) forget(id);
  emit_line(line);
}

static void disconnect(void) {
  if (sock >= 0) {
    // Deliver what Nesso sent before closing, as the socket's data events precede its close.
    char chunk[65536];
    ssize_t received;
    fcntl(sock, F_SETFL, fcntl(sock, F_GETFL) | O_NONBLOCK);
    while ((received = read(sock, chunk, sizeof chunk)) > 0) {
      append(&host, chunk, (size_t)received);
      each_line(&host, from_host);
    }
    close(sock);
    sock = -1;
    host.length = host.scanned = 0;
  }
  for (size_t i = 0; i < pending_count; i++) {
    fail(pending[i].data, pending[i].length, unreachable);
    free(pending[i].data);
  }
  pending_count = 0;
  if (ended) exit(0);
}

static int connect_socket(void) {
  struct sockaddr_un target;
  memset(&target, 0, sizeof target);
  target.sun_family = AF_UNIX;
  if (strlen(address) >= sizeof target.sun_path) return 0;
  strcpy(target.sun_path, address);
  int fd = socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd < 0) return 0;
  if (connect(fd, (struct sockaddr *)&target, sizeof target) < 0) {
    close(fd);
    return 0;
  }
  sock = fd;
  generation++;
  return 1;
}

static int send_line(span line) {
  output.length = 0;
  append(&output, line.start, (size_t)(line.end - line.start));
  append_text(&output, "\n");
  const char *data = output.data;
  size_t remaining = output.length;
  while (remaining) {
    ssize_t written = write(sock, data, remaining);
    if (written < 0) {
      if (errno == EINTR) continue;
      return 0;
    }
    data += written;
    remaining -= (size_t)written;
  }
  return 1;
}

static void from_client(span line) {
  span id = member(line, "\"id\""), method = member(line, "\"method\"");
  int plain = id.start && is_plain_id(id);
  if ((size_t)(line.end - line.start) >= REQUEST_LIMIT) {
    if (plain) fail(id.start, (size_t)(id.end - id.start), oversized);
    return;
  }
  if (plain && method.start && *method.start == '"') track(id);
  if ((sock < 0 && !connect_socket()) || !send_line(line)) disconnect();
}

static void end_input(void) {
  ended = 1;
  if (sock < 0) exit(0);
  shutdown(sock, SHUT_WR);
}

int main(int argc, char **argv) {
  if (argc != 2) {
    fputs("Usage: nesso-mcp SOCKET\n", stderr);
    return 64;
  }
  address = argv[1];
  signal(SIGPIPE, SIG_IGN);
  char chunk[65536];
  for (;;) {
    struct pollfd fds[2] = {{ended ? -1 : STDIN_FILENO, POLLIN, 0}, {sock, POLLIN, 0}};
    unsigned polled = generation;
    if (poll(fds, 2, -1) < 0) {
      if (errno == EINTR) continue;
      perror("nesso-mcp");
      return 1;
    }
    if (fds[0].revents) {
      ssize_t received = read(STDIN_FILENO, chunk, sizeof chunk);
      if (received > 0) {
        append(&input, chunk, (size_t)received);
        each_line(&input, from_client);
      } else if (received == 0 || (errno != EINTR && errno != EAGAIN)) {
        end_input();
      }
    }
    if (fds[1].revents && sock >= 0 && generation == polled) {
      ssize_t received = read(sock, chunk, sizeof chunk);
      if (received > 0) {
        append(&host, chunk, (size_t)received);
        each_line(&host, from_host);
      } else if (received == 0 || (errno != EINTR && errno != EAGAIN)) {
        disconnect();
      }
    }
  }
}
