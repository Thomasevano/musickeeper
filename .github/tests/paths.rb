require 'tmpdir'
require 'yaml'

steps = YAML.safe_load_file('.github/workflows/checks.yml').dig('jobs', 'changes', 'steps')
diff = steps.find { |step| step['id'] == 'diff' }

def git(*args)
  system('git', *args, exception: true)
end

Dir.mktmpdir do |dir|
  Dir.chdir(dir) do
    git('init', '-q', '--template=')
    git('config', 'user.name', 'Fixture')
    git('config', 'user.email', 'fixture@example.org')
    git('commit', '-qm', 'base', '--allow-empty')
    base = `git rev-parse HEAD`.strip
    %w[HEAD HEAD^1].each { |name| File.write(name, 'unknown path') }
    git('add', '--', 'HEAD', 'HEAD^1')
    git('commit', '-qm', 'revision-like paths')

    ['HEAD^1', base].each do |revision|
      output = File.join(dir, 'output')
      File.write(output, '')
      env = { 'BASE' => revision, 'RULES' => diff.dig('env', 'RULES'), 'GITHUB_OUTPUT' => output }
      system(env, RbConfig.ruby, '-e', diff.fetch('run'), exception: true)
      expected = %w[lint=run tests=run e2e=true preview=true workflows=false dependabot=false]
      abort "incomplete selection for #{revision}" unless File.readlines(output, chomp: true).sort == expected.sort
    end
  end
end
