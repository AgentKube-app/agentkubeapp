// Secret references in agent, tool and skill files (`${NAME}`): part of the file format, shared with the connector's
// inventory (packages/connector). Values never travel; only names.
import { currentSettingName, SETTING_PREFIX } from './rename.js';

/** A secret's name, as Keys and secrets and the connector's inventory accept it. */
export const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const SECRET_REF = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
/** The `${NAME}` references in a text, in order of first use, each once. */
export function secretRefs(text: string): string[] {
  const out: string[] = [];
  for (const m of String(text ?? '').matchAll(SECRET_REF)) if (SECRET_NAME.test(m[1]) && !out.includes(m[1])) out.push(m[1]);
  return out;
}

/** Names a gateway never takes as a customer's key: its own settings (AGENTKUBEAPP_* and the older prefixes), those of the
 *  program and the system it runs on, and those that change how the tools it starts run (what they load, trust or call).
 *  A value is not saved under one and none is sent in a header; a line written by hand in /data/.env still reaches the
 *  tools as before. */
const SYSTEM_NAMES = new Set(['PATH', 'HOME', 'HOSTNAME', 'PWD', 'OLDPWD', 'USER', 'LOGNAME', 'SHELL', 'SHLVL', 'TERM', 'LANG', 'TZ', 'TMPDIR',
  'NODE_ENV', 'NODE_OPTIONS', 'NODE_PATH', 'NODE_VERSION', 'NODE_EXTRA_CA_CERTS', 'YARN_VERSION', 'PLAYWRIGHT_BROWSERS_PATH', 'PYTHONPATH', 'LD_LIBRARY_PATH', 'LD_PRELOAD',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY',
  // shells
  'ENV', 'BASH_ENV', 'BASH', 'SHELLOPTS', 'BASHOPTS', 'IFS', 'CDPATH', 'PS4', 'PROMPT_COMMAND', 'EDITOR', 'VISUAL', 'PAGER', 'BROWSER',
  // what is trusted, and how names are looked up
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'SSLKEYLOGFILE', 'OPENSSL_CONF', 'OPENSSL_MODULES', 'OPENSSL_ENGINES', 'CURL_CA_BUNDLE', 'CURL_HOME', 'REQUESTS_CA_BUNDLE', 'AWS_CA_BUNDLE', 'HOSTALIASES', 'RES_OPTIONS', 'LOCALDOMAIN',
  // what programs load or start
  'NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_USE_ENV_PROXY', 'NODE_USE_SYSTEM_CA', 'NODE_REPL_EXTERNAL_MODULE', 'NODE_V8_COVERAGE', 'NODE_REDIRECT_WARNINGS', 'NODE_DEBUG', 'NODE_ICU_DATA', 'NODE_COMPILE_CACHE', 'UV_THREADPOOL_SIZE',
  'GCONV_PATH', 'LOCPATH', 'NLSPATH', 'GETCONF_DIR', 'PERL5LIB', 'PERL5OPT', 'PERL5DB', 'PERLLIB', 'RUBYOPT', 'RUBYLIB', 'JAVA_TOOL_OPTIONS', 'JDK_JAVA_OPTIONS', '_JAVA_OPTIONS', 'CLASSPATH',
  'PYTHONSTARTUP', 'PYTHONHOME', 'PYTHONUSERBASE', 'PYTHONINSPECT', 'PYTHONWARNINGS', 'PYTHONBREAKPOINT', 'PYTHONEXECUTABLE', 'PYTHONPLATLIBDIR', 'PYTHONPYCACHEPREFIX', 'PYTHONHTTPSVERIFY',
  'GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_ASKPASS', 'SSH_ASKPASS', 'GIT_EXEC_PATH', 'GIT_TEMPLATE_DIR', 'GIT_EDITOR', 'GIT_SEQUENCE_EDITOR', 'GIT_PAGER', 'GIT_EXTERNAL_DIFF', 'GIT_PROXY_COMMAND', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_SSL_NO_VERIFY', 'GIT_SSL_CAINFO', 'GIT_SSL_CAPATH',
  'DOTNET_STARTUP_HOOKS', 'DOTNET_ADDITIONAL_DEPS', 'DOTNET_ROOT', 'CORECLR_ENABLE_PROFILING', 'CORECLR_PROFILER', 'CORECLR_PROFILER_PATH']);
/** Whole families of such names: the loader's (LD_AUDIT, LD_PRELOAD), a shell's functions, and npm's, pip's and git's
 *  settings given as variables. */
const SYSTEM_PREFIXES = ['LD_', 'DYLD_', 'BASH_FUNC_', 'GIT_CONFIG', 'NPM_CONFIG_', 'PIP_CONFIG', 'PIP_CERT', 'PIP_TRUSTED_HOST', 'MALLOC_', 'GLIBC_'];
export const reservedSecretName = (name: string): boolean => {
  const n = name.toUpperCase();
  return currentSettingName(name).startsWith(SETTING_PREFIX) || SYSTEM_NAMES.has(n) || SYSTEM_PREFIXES.some((p) => n.startsWith(p));
};
