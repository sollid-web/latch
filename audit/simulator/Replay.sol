// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// Test stand-in for the market only: it answers as the Uniswap pool, its factory and its router, with the price it is given.
// The vaults it drives are the real contracts/LatchVault.sol. Never deployed to a live chain.
import {UniMath} from "UniMath.sol";
import {TestERC20} from "Helpers.sol";

interface IVaultR {
    function tick() external;
    function direction() external view returns (uint8);
}

interface IRouterP {
    struct P {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }
}

contract Replay {
    address public immutable token0;
    address public immutable token1;
    uint24 public constant fee = 500;
    int24 internal avg;
    int24 internal spot;
    address[] internal vaults;

    constructor(address a, address b) {
        (token0, token1) = a < b ? (a, b) : (b, a);
    }

    function factory() external view returns (address) {
        return address(this);
    }

    function getPool(address, address, uint24) external view returns (address) {
        return address(this);
    }

    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool) {
        return (0, spot, 0, 0, 0, 0, true);
    }

    function observe(uint32[] calldata ago) external view returns (int56[] memory cum, uint160[] memory liq) {
        cum = new int56[](2);
        liq = new uint160[](2);
        cum[1] = int56(avg) * int56(uint56(ago[0]));
    }

    /// Fills at the live price, less the pool's 0.05%.
    function exactInputSingle(IRouterP.P calldata p) external payable returns (uint256 out) {
        TestERC20(p.tokenIn).transferFrom(msg.sender, address(this), p.amountIn);
        out = (UniMath.getQuoteAtTick(spot, uint128(p.amountIn), p.tokenIn, p.tokenOut) * (1_000_000 - fee)) / 1_000_000;
        require(out >= p.amountOutMinimum, "Too little received");
        TestERC20(p.tokenOut).mint(p.recipient, out);
    }

    /// A clone of the vault, as the live factory makes them.
    function clone(address impl) external returns (address v) {
        bytes memory code = abi.encodePacked(hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", impl, hex"5af43d82803e903d91602b57fd5bf3");
        assembly {
            v := create(0, add(code, 32), mload(code))
        }
        vaults.push(v);
    }

    /// One hour: set the market, then ask every vault to trade. Each decides for itself.
    function step(int24 avg_, int24 spot_) external {
        avg = avg_;
        spot = spot_;
        for (uint256 i = 0; i < vaults.length; i++) {
            try IVaultR(vaults[i]).tick() {} catch {}
        }
    }
}
