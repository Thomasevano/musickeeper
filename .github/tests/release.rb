require 'fileutils'
require 'json'
require 'open3'
require 'tmpdir'
require 'yaml'

steps = YAML.safe_load_file('.github/workflows/checks.yml').dig('jobs', 'changes', 'steps')
DIFF = steps.find { |step| step['id'] == 'diff' }
HEAD = { ref: 'release-please--branches--main--components--musickeeper', repo: { full_name: 'example/repo' } }
RELEASE = { base: { ref: 'main' }, head: HEAD, labels: [{ name: 'autorelease: pending' }],
            title: 'chore(main): release 0.11.1' }
PACKAGE = { version: '0.11.0', dependencies: { lib: '1' }, scripts: { test: 'node test' } }
BUMP = PACKAGE.merge(version: '0.11.1')
FULL = %w[lint=run tests=run e2e=true preview=true workflows=false dependabot=false]
LIGHT = %w[lint=skip tests=skip e2e=false preview=false workflows=false dependabot=false]

def git(*args)
  system('git', *args, exception: true)
end

def check(name, expected, package: BUMP.to_json, extra: nil, pr: RELEASE, event: 'pull_request', base: 'HEAD^1')
  Dir.mktmpdir do |dir|
    Dir.chdir(dir) do
      git('init', '-q', '--template=')
      git('config', 'user.name', 'Fixture')
      git('config', 'user.email', 'fixture@example.org')
      File.write('package.json', PACKAGE.to_json)
      File.write('CHANGELOG.md', 'previous release')
      git('add', '.')
      git('commit', '-qm', 'base')
      File.write('package.json', package)
      if extra == :executable
        File.chmod(0755, 'package.json')
      elsif extra
        FileUtils.mkdir_p(File.dirname(extra))
        File.write(extra, 'changed')
      end
      git('add', '.')
      git('commit', '-qm', 'update')

      File.write('event.json', { pull_request: pr }.to_json)
      File.write('output', '')
      env = { 'BASE' => base, 'RULES' => DIFF.dig('env', 'RULES'), 'GITHUB_OUTPUT' => 'output',
              'GITHUB_EVENT_NAME' => event, 'GITHUB_EVENT_PATH' => 'event.json', 'GITHUB_REPOSITORY' => 'example/repo' }
      _, error, status = Open3.capture3(env, RbConfig.ruby, '-e', DIFF.fetch('run'))
      actual = File.readlines('output', chomp: true)
      if expected == :failure
        abort name unless !status.success? && error.include?('Cannot determine changed paths') && actual.empty?
      else
        abort "#{name}: #{actual} #{error}" unless status.success? && actual.sort == expected.sort
      end
    end
  end
end

check('release with changelog', LIGHT, extra: 'CHANGELOG.md')
check('version alone', LIGHT)
check('minor bump', LIGHT, package: BUMP.merge(version: '0.12.0').to_json)
check('executable manifest', FULL, extra: :executable)
check('dependency', FULL, package: BUMP.merge(dependencies: { lib: '2' }).to_json)
check('script', FULL, package: BUMP.merge(scripts: { test: 'other' }).to_json)
check('other property', FULL, package: BUMP.merge(private: true).to_json)
%w[pnpm-lock.yaml app.ts README.md].each { |path| check(path, FULL, extra: path) }
check('invalid JSON', FULL, package: '{')
check('duplicate key', FULL, package: BUMP.to_json.sub('{', '{"scripts":{},'))
[nil, 1, 'v1.0.0', '0.11.01', "0.11.1\n", '0.10.9', '0.12.0-rc.1', '9999999999999999.0.0'].each do |version|
  check("invalid bump #{version.inspect}", FULL, package: BUMP.merge(version: version).to_json)
end
check('imitated release', FULL, pr: RELEASE.merge(labels: []))
check('normal branch', FULL, pr: RELEASE.merge(head: HEAD.merge(ref: 'feature')))
check('fork', FULL, pr: RELEASE.merge(head: HEAD.merge(repo: { full_name: 'fork/repo' })))
check('other base', FULL, pr: RELEASE.merge(base: { ref: 'next' }))
check('direct push', FULL, event: 'push')
check('missing base', :failure, base: 'HEAD~2')

# Release metadata alone must not change the usual path rules.
{
  'CHANGELOG.md' => LIGHT,
  '.github/dependabot.yml' => %w[lint=skip tests=skip e2e=false preview=false workflows=false dependabot=true],
  '.github/workflows/checks.yml' => %w[lint=run tests=run e2e=false preview=false workflows=true dependabot=false],
  'tests/unit/app.spec.ts' => %w[lint=run tests=run e2e=false preview=false workflows=false dependabot=false],
  'tests/e2e/app.spec.ts' => %w[lint=run tests=skip e2e=true preview=false workflows=false dependabot=false],
  'tests/e2e/pwa_precache.spec.ts' => %w[lint=run tests=skip e2e=true preview=true workflows=false dependabot=false]
}.each do |path, expected|
  check(path, expected, package: PACKAGE.to_json, extra: path)
end
