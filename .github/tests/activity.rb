require 'json'
require 'tmpdir'
require 'yaml'

steps = YAML.safe_load_file('.github/workflows/checks.yml').dig('jobs', 'changes', 'steps')
script = steps.find { |step| step['id'] == 'merge' }.fetch('run')
ref = 'refs/heads/main'
merge = { ref: ref, before: 'A', after: 'B', activity_type: 'pr_merge', timestamp: '2026-01-01T00:00:00Z' }
rewind = merge.merge(before: 'B', after: 'A', activity_type: 'force_push')

Dir.mktmpdir do |dir|
  File.write("#{dir}/gh", "#!/bin/sh\nprintf '%s' \"$ACTIVITY\"\n")
  File.chmod(0755, "#{dir}/gh")
  output = "#{dir}/output"
  env = { 'PATH' => dir, 'GITHUB_OUTPUT' => output, 'GITHUB_REPOSITORY' => 'example/repo',
          'GITHUB_REF' => ref, 'BEFORE' => 'A', 'GITHUB_SHA' => 'B' }
  now = Time.utc(2026, 1, 1).to_i
  [
    ['current merge', [merge], now, true],
    ['rewind visible, direct push delayed', [rewind, merge], now + 60, false],
    ['both updates delayed', [merge], now + 60, false],
    ['direct push', [merge.merge(activity_type: 'push')], now, false],
    ['missing activity', [], now, false]
  ].each do |name, entries, pushed_at, skip|
    File.write(output, '')
    env.update('ACTIVITY' => entries.to_json, 'PUSHED_AT' => pushed_at.to_s)
    system(env, RbConfig.ruby, '-e', script, exception: true)
    abort name unless File.read(output) == (skip ? "mode=skip\n" : '')
  end
end
