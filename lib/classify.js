'use strict';

/**
 * 저장소 → 카테고리 분류.
 * GitHub API 는 카테고리를 주지 않으므로 토픽·설명·이름·언어를 규칙으로 점수화한다.
 * (어느 카테고리에도 걸리지 않으면 '기타' — 전체 탭에는 항상 노출된다)
 */

const CATEGORIES = [
  {
    key: 'ai',
    label: 'AI·LLM',
    emoji: '🤖',
    topics: [
      'ai', 'llm', 'llms', 'artificial-intelligence', 'machine-learning', 'deep-learning',
      'gpt', 'openai', 'chatgpt', 'transformer', 'transformers', 'rag', 'agent', 'agents',
      'ai-agent', 'llmops', 'diffusion', 'stable-diffusion', 'text-generation', 'inference',
      'embeddings', 'vector-database', 'prompt-engineering', 'mcp', 'model', 'neural-network',
      'pytorch', 'tensorflow', 'computer-vision', 'nlp', 'fine-tuning', 'ollama', 'llama',
      'voice-cloning', 'speech-recognition', 'text-to-image', 'copilot', 'coding-agent',
      'ai-coding', 'agentic', 'code-generation', 'vibe-coding',
    ],
    words: [
      'ai', 'llm', 'gpt', 'chatbot', 'agent', 'transformer', 'diffusion', 'inference',
      'neural', 'machine learning', 'deep learning', 'model', 'prompt', 'embedding',
      'vision', 'speech', 'ollama', 'llama',
    ],
    languages: [],
  },
  {
    key: 'web',
    label: '웹·프론트엔드',
    emoji: '🌐',
    topics: [
      'react', 'vue', 'svelte', 'nextjs', 'nuxt', 'angular', 'frontend', 'css', 'tailwindcss',
      'html', 'ui', 'ui-components', 'component-library', 'web', 'browser', 'vite', 'webpack',
      'astro', 'remix', 'solidjs', 'webassembly', 'wasm', 'design-system', 'animation',
      'threejs', 'canvas', 'pwa', 'jamstack', 'static-site-generator', 'headless',
      'react-native', 'electron', 'tauri', 'htmx', 'jquery', 'storybook', 'web-components',
    ],
    words: [
      'frontend', 'front-end', 'react', 'vue', 'svelte', 'css', 'tailwind', 'browser',
      'website', 'web app', 'component', 'design system', 'ui library', 'dom', 'html',
    ],
    languages: [],
  },
  {
    key: 'backend',
    label: '백엔드·인프라',
    emoji: '⚙️',
    topics: [
      'backend', 'server', 'kubernetes', 'k8s', 'docker', 'container', 'devops', 'terraform',
      'infrastructure', 'cloud', 'serverless', 'microservices', 'api', 'rest-api', 'graphql',
      'grpc', 'database', 'postgres', 'postgresql', 'mysql', 'redis', 'sqlite', 'mongodb',
      'message-queue', 'kafka', 'rabbitmq', 'nginx', 'load-balancing', 'observability',
      'monitoring', 'distributed-systems', 'reverse-proxy', 'cicd', 'deployment', 'self-hosted',
      'homelab', 'gateway', 'service-mesh', 'wasm-runtime', 'kernel', 'operating-system',
      'linux', 'distributed', 'containers', 'storage',
    ],
    words: [
      'backend', 'server', 'kubernetes', 'docker', 'container', 'database', 'proxy',
      'infrastructure', 'devops', 'cloud', 'deploy', 'microservice', 'api gateway', 'queue',
    ],
    languages: [],
  },
  {
    key: 'cli',
    label: 'CLI·개발도구',
    emoji: '🛠️',
    topics: [
      'cli', 'command-line', 'command-line-tool', 'terminal', 'shell', 'tui', 'editor',
      'developer-tools', 'devtools', 'productivity', 'git', 'vim', 'neovim', 'zsh', 'bash',
      'dotfiles', 'linter', 'formatter', 'code-editor', 'ide', 'build-tool', 'package-manager',
      'golang-cli', 'rust-cli', 'automation', 'dotfile', 'syntax-highlighting', 'fuzzy-finder',
      'workflow', 'tooling', 'debugger', 'testing',
    ],
    words: [
      'cli', 'command line', 'terminal', 'shell', 'editor', 'developer tool', 'linter',
      'formatter', 'package manager', 'git', 'tui', 'build tool', 'debugger', 'toolkit',
    ],
    languages: [],
  },
  {
    key: 'data',
    label: '데이터·ML',
    emoji: '📊',
    topics: [
      'data-science', 'data', 'data-analysis', 'analytics', 'data-visualization',
      'visualization', 'pandas', 'numpy', 'jupyter', 'notebook', 'etl', 'data-pipeline',
      'big-data', 'spark', 'dbt', 'data-engineering', 'statistics', 'time-series', 'charts',
      'dashboard', 'dataframe', 'sql', 'olap', 'clickhouse', 'airflow', 'scraping', 'crawler',
    ],
    words: [
      'data science', 'analytics', 'data analysis', 'visualization', 'pandas', 'dataframe',
      'notebook', 'etl', 'pipeline', 'statistics', 'chart', 'scraper', 'dataset',
    ],
    languages: ['Jupyter Notebook'],
  },
  {
    key: 'mobile',
    label: '모바일·게임',
    emoji: '📱',
    topics: [
      'android', 'ios', 'mobile', 'flutter', 'react-native', 'swiftui', 'kotlin-android',
      'game', 'game-engine', 'gamedev', 'unity', 'godot', 'unreal-engine', 'minecraft',
      'emulator', 'retro-gaming', 'game-development', 'jetpack-compose', 'xamarin', 'games',
    ],
    words: [
      'android', 'ios', 'mobile app', 'flutter', 'game', 'game engine', 'minecraft',
      'emulator', 'unity', 'godot', 'compose', 'swiftui',
    ],
    languages: ['Swift', 'Kotlin', 'Dart', 'GDScript', 'C#'],
  },
  {
    key: 'security',
    label: '보안·네트워크',
    emoji: '🔒',
    topics: [
      'security', 'cybersecurity', 'cryptography', 'encryption', 'penetration-testing',
      'pentest', 'hacking', 'vulnerability', 'osint', 'malware', 'reverse-engineering',
      'network', 'networking', 'vpn', 'proxy', 'firewall', 'tls', 'auth', 'authentication',
      'authorization', 'privacy', 'password-manager', 'scanner', 'exploit', 'forensics',
      'zero-trust', 'ssh', 'dns', 'wireguard', 'tor',
    ],
    words: [
      'security', 'vulnerability', 'encryption', 'penetration', 'privacy', 'network',
      'password', 'firewall', 'malware', 'audit', 'auth', 'vpn', 'ssh', 'proxy',
    ],
    languages: [],
  },
];

const CATEGORY_BY_KEY = new Map(CATEGORIES.map((c) => [c.key, c]));

const OTHER = { key: 'other', label: '기타', emoji: '📦' };

function tokenize(repo) {
  const haystack = [
    (repo.description || '').toLowerCase(),
    (repo.name || '').toLowerCase().replace(/[-_]/g, ' '),
    (repo.topics || []).join(' ').toLowerCase(),
  ].join(' ');
  // 짧은 단어('ai')가 'email', 'maintain' 같은 단어 안에서 걸리는 것을 막기 위해 토큰 단위로 본다.
  const tokens = new Set(haystack.split(/[^a-z0-9+#.]+/).filter(Boolean));
  return { haystack, tokens };
}

/**
 * 점수 기반 분류. 토픽 일치 3점, 단어 일치 1.5점, 언어 일치 1점.
 * @returns {{key:string,label:string,emoji:string,categories:string[],score:number}}
 */
function classify(repo) {
  const topics = new Set((repo.topics || []).map((t) => String(t).toLowerCase()));
  const { haystack, tokens } = tokenize(repo);
  const language = repo.language || '';
  const scored = [];

  for (const category of CATEGORIES) {
    let score = 0;
    for (const topic of category.topics) {
      if (topics.has(topic)) score += 3;
    }
    for (const word of category.words) {
      if (word.includes(' ')) {
        if (haystack.includes(word)) score += 1.5;
      } else if (tokens.has(word)) {
        score += 1.5;
      }
    }
    if (category.languages.includes(language)) score += 1;
    if (score > 0) scored.push({ category, score });
  }

  if (!scored.length) {
    return { key: OTHER.key, label: OTHER.label, emoji: OTHER.emoji, categories: [], score: 0 };
  }

  scored.sort((a, b) => b.score - a.score);
  const primary = scored[0].category;
  const categories = scored
    .filter((item) => item.score >= 1.5)
    .slice(0, 3)
    .map((item) => item.category.key);

  return {
    key: primary.key,
    label: primary.label,
    emoji: primary.emoji,
    categories,
    score: Math.round(scored[0].score * 10) / 10,
  };
}

function categoryLabel(key) {
  if (key === OTHER.key) return OTHER.label;
  const found = CATEGORY_BY_KEY.get(key);
  return found ? found.label : OTHER.label;
}

const CATEGORY_PUBLIC = [
  { key: 'all', label: '전체', emoji: '📚' },
  ...CATEGORIES.map((c) => ({ key: c.key, label: c.label, emoji: c.emoji })),
];

module.exports = { CATEGORIES, CATEGORY_PUBLIC, OTHER, classify, categoryLabel };
