# The formula for the tap egeuysall/homebrew-one (it lives at Formula/ai.rb there). It installs the `one` command.
# url, version and sha256 come from scripts/release.sh: update them with each release.
class Ai < Formula
  desc "Coding agent for your terminal: a from-scratch code model writes every function, checked in a sandbox"
  homepage "https://one.egeuysal.com"
  url "https://one.egeuysal.com/one-darwin-arm64.tar.gz"
  version "0.1.1"
  sha256 "91e43b0427caba283946703425453edcd05cc4bc7d34c879bc5497a84ab641eb"
  depends_on arch: :arm64
  depends_on :macos

  def install
    bun = which("bun", "#{ENV["PATH"]}:#{HOMEBREW_PREFIX}/bin:#{Dir.home}/.bun/bin")
    odie "one needs Bun. Install it first: brew install oven-sh/bun/bun" unless bun
    libexec.install Dir.glob("*", File::FNM_DOTMATCH) - %w[. ..]
    cd libexec do
      system bun, "install", "--frozen-lockfile"
    end
    (bin/"one").write <<~SH
      #!/usr/bin/env sh
      export PATH="$HOME/.bun/bin:#{HOMEBREW_PREFIX}/bin:/usr/local/bin:$PATH"
      exec bun "#{libexec}/packages/cli/src/cli.tsx" "$@"
    SH
  end

  def caveats
    <<~EOS
      one needs Bun (brew install oven-sh/bun/bun) and Docker or OrbStack: it checks every change in a sandbox.
    EOS
  end

  test do
    assert_match "Usage", shell_output("#{bin}/one --help")
  end
end
