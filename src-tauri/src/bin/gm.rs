use clap::Parser;
use ghostmetal_desktop_lib::cli::{args::CliArgs, run_cli};

#[tokio::main]
async fn main() {
    let args = CliArgs::parse();
    let code = run_cli(args).await;
    std::process::exit(code);
}
