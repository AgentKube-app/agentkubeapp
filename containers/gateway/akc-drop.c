/* akc-drop: runs a command as a tools user and nothing else (item 6a, the conversation sandbox; F5 D, per-conversation users).
 *   akc-drop <command> [args...]              as the shared `tools` user (uid and gid 1002): the sealed sandbox, the probe
 *   akc-drop --uid=<N> <command> [args...]    as the conversation's own user N, 20000 <= N <= 20999 (weak mode): uid N,
 *                                             primary group N, supplementary group tools (1002) only
 * The connector (user 1001) starts each conversation's sandbox through it, so tool code never runs as the connector's own
 * user and cannot read its keys, its /data or its process. It holds only the setuid and setgid file capabilities, never
 * root's; the target ids are fixed here (1002, or the pool), so it can switch to nothing else: never root, never the
 * connector, never a system account. After the switch it keeps no capabilities and sets no_new_privs, so nothing it starts
 * can gain any. Build: cc -O2 -Wall -o akc-drop akc-drop.c; setcap cap_setuid,cap_setgid=ep */
#define _GNU_SOURCE
#include <grp.h>
#include <linux/capability.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <sys/stat.h>
#include <unistd.h>

#define TOOLS_ID 1002
#define POOL_FIRST 20000
#define POOL_LAST 20999

/* "--uid=N" with N all digits and inside the pool; -1 otherwise. */
static long pool_uid(const char *a) {
  const char *p = a + strlen("--uid=");
  if (!*p || strlen(p) > 5) return -1;
  for (const char *q = p; *q; q++) if (*q < '0' || *q > '9') return -1;
  long n = strtol(p, NULL, 10);
  return n >= POOL_FIRST && n <= POOL_LAST ? n : -1;
}

int main(int argc, char **argv) {
  int at = 1;
  uid_t id = TOOLS_ID;
  if (argc > 1 && strncmp(argv[1], "--uid=", 6) == 0) {
    long n = pool_uid(argv[1]);
    if (n < 0) { fprintf(stderr, "akc-drop: the uid must be between %d and %d\n", POOL_FIRST, POOL_LAST); return 2; }
    id = (uid_t)n; at = 2;
  }
  if (argc <= at) { fprintf(stderr, "usage: akc-drop [--uid=%d..%d] <command> [args...]\n", POOL_FIRST, POOL_LAST); return 2; }
  /* The group tools stays a supplementary group: the conversation's folders are group tools and setgid, so what the tools
   * make there stays the connector's to adopt; anything made elsewhere (/tmp) is the conversation's own group. */
  gid_t groups[1] = { TOOLS_ID };
  if (setgroups(1, groups) != 0 || setresgid(id, id, id) != 0 || setresuid(id, id, id) != 0) { perror("akc-drop: cannot switch to the tools user"); return 126; }
  /* Going from one unprivileged id to another keeps the file capabilities: drop every one of them now (and the ambient
   * set), so the command can never switch again, to root or anyone. */
  struct __user_cap_header_struct hdr = { _LINUX_CAPABILITY_VERSION_3, 0 };
  struct __user_cap_data_struct none[2] = { { 0, 0, 0 }, { 0, 0, 0 } };
  if (syscall(SYS_capset, &hdr, none) != 0 || prctl(PR_CAP_AMBIENT, PR_CAP_AMBIENT_CLEAR_ALL, 0, 0, 0) != 0) { perror("akc-drop: cannot drop capabilities"); return 126; }
  uid_t r, e, s; getresuid(&r, &e, &s);
  gid_t gr, ge, gs; getresgid(&gr, &ge, &gs);
  if (r != id || e != id || s != id || gr != id || ge != id || gs != id || setuid(0) == 0 || setuid(1001) == 0 || setgid(0) == 0) { fprintf(stderr, "akc-drop: user switch did not hold\n"); return 126; }
  if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0) { perror("akc-drop: no_new_privs"); return 126; }
  /* Files the tools make are the group's too (the connector, in group tools, adopts them). */
  umask(007);
  execvp(argv[at], argv + at);
  perror("akc-drop: exec");
  return 127;
}
