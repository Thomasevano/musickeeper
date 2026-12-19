require 'yaml'

# Model admission to GitHub's cancellation group, not runner timing or Coolify.
checks = YAML.safe_load_file('.github/workflows/checks.yml')
preview = YAML.safe_load_file('.github/workflows/pr-preview.yml')
selection = checks.fetch('concurrency')
cleanup = preview.fetch('jobs').fetch('destroy').fetch('concurrency')

def group(policy, pr, run)
  context = { 'github.event.pull_request.number' => pr, 'github.run_id' => run }
  policy.fetch('group').gsub(/\$\{\{ (.*?) \}\}/) do
    Regexp.last_match(1).split(' || ').filter_map { |key| context.fetch(key) }.first.to_s
  end
end

def cancels?(policy, pr, running)
  policy.fetch('cancel-in-progress') == true && group(policy, pr, 102) == running
end

pending = group(selection, 7, 101)
abort 'close must cancel pending selection' unless cancels?(cleanup, 7, pending)
abort 'even a docs-only update must supersede the previous run' unless cancels?(selection, 7, pending)
abort 'other PRs must stay independent' if cancels?(cleanup, 8, pending)
abort 'pushes must not supersede each other' if cancels?(selection, nil, group(selection, nil, 101))
